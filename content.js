// Content script for ARD Dual Subtitles

console.log("ARDLin Extension Loaded");

// State
let originalCues = [];
let dualCues = [];
let overlayElement = null;
let subtitleLineGerman = null;
let subtitleLineTranslated = null;
let hasWarnedApiKey = false;
let currentSubtitleUrl = null;

// Streaming State
let translatedUntilTime = 0;
let isFetchingTranslation = false;
let isContextInvalidated = false;
let settings = null;

// Cache Configuration
const CACHE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 Days

// Listen for messages from background script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "SUBTITLE_URL_FOUND") {
        if (currentSubtitleUrl === message.url) return; // Ignore duplicate requests
        currentSubtitleUrl = message.url;

        console.log("Content script received subtitle URL:", message.url);
        fetchAndProcessSubtitles(message.url);
    }
});

async function fetchAndProcessSubtitles(url) {
    try {
        const response = await fetch(url);
        const text = await response.text();

        const parser = new EbuTtParser(text);
        originalCues = parser.parse();

        // Initialize dualCues with "Translating" placeholder
        dualCues = originalCues.map(c => ({ ...c, translatedText: "Translating" }));
        translatedUntilTime = 0;

        console.log(`Parsed ${originalCues.length} cues.`);

        // 1. Cleanup Old Caches
        cleanupCache();

        // 2. Try Load from Cache
        const loadedFromCache = await loadFromCache(url);
        if (loadedFromCache) {
            console.log("Restored translations from cache.");
        }

        // Get Settings
        settings = await chrome.storage.sync.get([
            'apiKey', // legacy fallback
            'apiKey_openai',
            'apiKey_gemini',
            'apiKey_deepseek',
            'targetLang',
            'fontSizeGerman',
            'fontSizeTranslated',
            'provider'
        ]);

        // Resolve active API Key
        let activeKey = "";
        if (settings.provider === 'gemini') activeKey = settings.apiKey_gemini;
        else if (settings.provider === 'deepseek') activeKey = settings.apiKey_deepseek;
        else if (settings.provider === 'openai') activeKey = settings.apiKey_openai;

        // Fallback to legacy single key if specific one is missing (migration support)
        if (!activeKey && settings.apiKey) activeKey = settings.apiKey;

        // Store resolved key nicely in settings object for easy access later
        settings.activeApiKey = activeKey;

        if (!settings.activeApiKey && settings.provider !== "free-google") {
            if (!hasWarnedApiKey) {
                console.log("ARD Dual Subtitles: No API Key found. Defaulting to Free Google Translate.");
                // We don't force switching the setting here, but the background script will handle it via fallback if we pass empty key
                hasWarnedApiKey = true;
            }
        } else if (settings.provider === "free-google") {
            if (!hasWarnedApiKey) {
                console.log("ARD Dual Subtitles: Using Free Google Translate.");
                hasWarnedApiKey = true;
            }
        }

        startSubtitleSync();

        // Apply Font Size AFTER creating elements
        updateFontSize(settings.fontSizeGerman, settings.fontSizeTranslated);

        // Initial Batch: Translate first 2 minutes if not fully covered by cache
        // If cache covered everything, translatedUntilTime would be updated? 
        // We'll trust our buffer logic to fill gaps. 
        // But let's trigger an initial check.
        await translateMore(null, 120);

    } catch (err) {
        console.error("Error processing subtitles:", err);
    }
}

// --- Caching Logic ---

async function loadFromCache(url) {
    return new Promise((resolve) => {
        chrome.storage.local.get(url, (result) => {
            const entry = result[url];
            if (entry && entry.translations) {
                // Apply cached translations to dualCues
                let matchCount = 0;
                entry.translations.forEach(t => {
                    const cue = dualCues.find(c => c.start === t.start && c.end === t.end);
                    if (cue) {
                        cue.translatedText = t.translatedText;
                        matchCount++;
                    }
                });
                console.log(`Applied ${matchCount} cached lines.`);
                resolve(true);
            } else {
                resolve(false);
            }
        });
    });
}

function saveToCache(url) {
    // Only save cues that have a translation
    const translations = dualCues
        .filter(c => c.translatedText)
        .map(c => ({
            start: c.start,
            end: c.end,
            translatedText: c.translatedText
        }));

    const entry = {
        timestamp: Date.now(),
        translations: translations
    };

    const data = {};
    data[url] = entry;

    chrome.storage.local.set(data, () => {
        console.log("Cache saved for", url);
    });
}

function cleanupCache() {
    chrome.storage.local.get(null, (items) => {
        const now = Date.now();
        const keysToRemove = [];

        for (const [key, val] of Object.entries(items)) {
            // Assume simple key detection or rely on object structure
            // If it smells like our cache (has timestamp and translations)
            if (val && val.timestamp && val.translations) {
                if (now - val.timestamp > CACHE_EXPIRY_MS) {
                    keysToRemove.push(key);
                }
            }
        }

        if (keysToRemove.length > 0) {
            chrome.storage.local.remove(keysToRemove, () => {
                console.log(`Cleaned up ${keysToRemove.length} expired cache entries.`);
            });
        }
    });
}

// --- Streaming Translation Logic ---

async function translateMore(forcedStartTime, secondsToBuffer) {
    if (isContextInvalidated) return;
    if (isFetchingTranslation) return;

    // Determine start time
    let startTime = (forcedStartTime !== null && forcedStartTime !== undefined) ? forcedStartTime : translatedUntilTime;
    const endTime = startTime + secondsToBuffer;

    // Filter for untranslated chunks (those still showing "Translating")
    const chunksToTranslate = dualCues.filter(c =>
        c.start >= startTime &&
        c.start < endTime &&
        (!c.translatedText || c.translatedText === "Translating")
    );

    // Update cursor
    if (startTime >= translatedUntilTime) {
        translatedUntilTime = endTime;
    }

    if (chunksToTranslate.length === 0) {
        return;
    }

    isFetchingTranslation = true;
    console.log(`Buffer Trigger: Translating ${chunksToTranslate.length} chunks...`);

    try {
        const targetLang = (settings && settings.targetLang) || "English";
        const provider = (settings && settings.provider) || "openai";

        // Resolve Key again (in case it changed via settings update, though we usually reload)
        // Ideally we should re-read from settings object which we update in the listener
        let apiKey = settings.activeApiKey;

        // if (!apiKey) return; // Allow missing key for fallback

        // Batch API Call
        // Adjusted batch size to accommodate 2 minute window (approx 50-70 lines)
        const batch = chunksToTranslate.slice(0, 100);
        let translatedBatch = null;
        let attempts = 0;
        const MAX_RETRIES = 3;

        while (attempts < MAX_RETRIES && !translatedBatch) {
            attempts++;
            try {
                if (attempts > 1) console.log(`Retry attempt ${attempts}...`);

                translatedBatch = await new Promise((resolve, reject) => {
                    try {
                        chrome.runtime.sendMessage({
                            type: "TRANSLATE_CHUNKS",
                            chunks: batch,
                            apiKey: apiKey,
                            targetLang: targetLang,
                            provider: provider
                        }, response => {
                            if (chrome.runtime.lastError) {
                                console.error("Runtime error in sendMessage:", chrome.runtime.lastError.message);
                                if (chrome.runtime.lastError.message.includes("Extension context invalidated")) {
                                    reject(new Error("Extension context invalidated"));
                                } else {
                                    resolve(null); // Other runtime errors, maybe retry
                                }
                                return;
                            }
                            if (response && response.success) resolve(response.translatedChunks);
                            else {
                                resolve(null);
                            }
                        });
                    } catch (err) {
                        reject(err);
                    }
                });

                // If success, break loop (translatedBatch is set)
                if (translatedBatch) break;

                // If null (API error but not crash), wait and retry
                if (attempts < MAX_RETRIES) await new Promise(r => setTimeout(r, 1000 * attempts));

            } catch (err) {
                if (err.message.includes("Extension context invalidated")) throw err; // Re-throw fatal
                console.error(`Attempt ${attempts} failed:`, err);
                if (attempts < MAX_RETRIES) await new Promise(r => setTimeout(r, 1000 * attempts));
            }
        }

        if (translatedBatch) {
            translatedBatch.forEach(tc => {
                const cue = dualCues.find(c => c.start === tc.start && c.end === tc.end);
                if (cue) {
                    cue.translatedText = tc.translatedText;
                }
            });

            // SAVE CACHE after successful batch
            if (currentSubtitleUrl) {
                saveToCache(currentSubtitleUrl);
            }
        } else {
            // Final Failure after retries
            console.warn("Max retries reached. Marking as error.");
            batch.forEach(chunk => {
                const cue = dualCues.find(c => c.start === chunk.start && c.end === chunk.end);
                if (cue) {
                    cue.translatedText = "Translation Error"; // Fallback text
                }
            });
            // We don't save cache for errors so it retries next reload
        }

    } catch (e) {
        console.error("Streaming translation error", e);
        if (e && e.message && e.message.includes("Extension context invalidated")) {
            console.warn("Extension context invalidated. Stopping script.");
            isContextInvalidated = true;

            if (subtitleLineTranslated) {
                subtitleLineTranslated.innerText = "Extension updated. Please reload page.";
                subtitleLineTranslated.style.color = "#ffcc00"; // Yellow
            }
            return;
        }
    } finally {
        if (!isContextInvalidated) {
            isFetchingTranslation = false;
        }
    }
}

// --- UI Logic ---

function injectOverlay() {
    if (document.getElementById("ard-dual-subs-overlay")) return;

    // Target the specific viewport to ensure subtitles stay with the video (e.g. fullscreen)
    const playerContainer = document.querySelector(".ardplayer-viewport") || document.querySelector(".ardplayer-player-node") || document.body;

    const overlayId = "ard-dual-subs-overlay";
    if (document.getElementById(overlayId)) return;

    overlayElement = document.createElement("div");
    overlayElement.id = overlayId;

    subtitleLineGerman = document.createElement("div");
    subtitleLineGerman.className = "ard-sub-line-german";

    subtitleLineTranslated = document.createElement("div");
    subtitleLineTranslated.className = "ard-sub-line-translated";

    overlayElement.appendChild(subtitleLineGerman);
    overlayElement.appendChild(subtitleLineTranslated);

    playerContainer.appendChild(overlayElement);
    overlayElement.style.display = "block";
}

function startSubtitleSync() {
    injectOverlay();

    const video = document.querySelector("video");
    if (!video) {
        console.error("Video element not found");
        return;
    }

    video.addEventListener("timeupdate", () => {
        const time = video.currentTime;

        // 1. Render
        const currentCue = dualCues.find(cue => time >= cue.start && time <= cue.end);

        if (currentCue) {
            subtitleLineGerman.innerText = currentCue.text;

            const transText = currentCue.translatedText;
            // Show the translated text, or keep "Translating" if not yet translated
            subtitleLineTranslated.innerText = (transText && transText !== "Translating") ? transText : "Translating";
            overlayElement.style.display = "block";
        } else {
            overlayElement.style.display = "none";
        }

        // 2. Buffer Management
        // If seeked far ahead (or behind, though translatedUntilTime usually grows)
        // We detect a jump if time is significantly larger than translatedUntilTime 
        // OR if we jumped backwards into an untranslated text (though backward jumps usually reuse cache if previously visited)
        // But simpler check: if we are displaying "..." for the current cue, and we aren't fetching, we absolutely need to fetch.

        if (time > translatedUntilTime + 5) {
            // We jumped forward.
            // Ensure we pick up the CURRENT cue as the start point.
            if (currentCue) {
                translatedUntilTime = currentCue.start;
            } else {
                translatedUntilTime = time;
            }
        }

        // Also: if we are stuck on "Translating" for the current cue and it's NOT fetching, force a fetch
        if (currentCue && (!currentCue.translatedText || currentCue.translatedText === "Translating") && !isFetchingTranslation) {
            // Force retry from this cue
            const lastCueEnd = dualCues[dualCues.length - 1]?.end || 0;
            if (translatedUntilTime < lastCueEnd) {
                // Optimization: Only force if we haven't tried recently? 
                // Whatever, translateMore checks isFetchingTranslation.
                // We might need to rewind translatedUntilTime if it mistakenly went past.
                if (translatedUntilTime > currentCue.start) {
                    translatedUntilTime = currentCue.start;
                }
                translateMore(null, 120);
            }
        }

        // Standard Streaming Fetch ahead
        if ((time + 30 > translatedUntilTime) && !isFetchingTranslation) {
            const lastCueEnd = dualCues[dualCues.length - 1]?.end || 0;
            if (translatedUntilTime < lastCueEnd) {
                translateMore(null, 120);
            }
        }
    });
}

window.addEventListener("load", () => {
    if (document.querySelector("video")) injectOverlay();
});

function updateFontSize(sizeGerman, sizeTranslated) {
    if (!subtitleLineGerman || !subtitleLineTranslated) return;

    // Scale translated text
    if (sizeTranslated) {
        subtitleLineTranslated.style.setProperty("font-size", `${sizeTranslated}px`, "important");
    }

    // Scale German text
    if (sizeGerman) {
        subtitleLineGerman.style.setProperty("font-size", `${sizeGerman}px`, "important");
    }
}

// Add listener for storage changes to update in real-time
chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'sync') {
        // We might get one or both, so we need to fetch current state to merge
        // Or just apply what changed if possible, but updateFontSize is stateless.
        // Easiest is to just re-read all or pass undefined for unchanged.
        // Let's rely on reading what changed.

        const newGerman = changes.fontSizeGerman ? changes.fontSizeGerman.newValue : null;
        const newTrans = changes.fontSizeTranslated ? changes.fontSizeTranslated.newValue : null;

        if (newGerman || newTrans) {
            updateFontSize(newGerman, newTrans);
        }

        // Handle Language or Provider Change
        const newLang = changes.targetLang ? changes.targetLang.newValue : null;
        const newProvider = changes.provider ? changes.provider.newValue : null;

        // Update keys if they changed
        if (changes.apiKey_openai) settings.apiKey_openai = changes.apiKey_openai.newValue;
        if (changes.apiKey_gemini) settings.apiKey_gemini = changes.apiKey_gemini.newValue;
        if (changes.apiKey_deepseek) settings.apiKey_deepseek = changes.apiKey_deepseek.newValue;

        // Re-resolve active key if provider or specific key changed
        if (newProvider || changes[`apiKey_${settings.provider}`]) {
            const prov = newProvider || settings.provider;
            if (prov === 'gemini') settings.activeApiKey = settings.apiKey_gemini;
            else if (prov === 'deepseek') settings.activeApiKey = settings.apiKey_deepseek;
            else if (prov === 'openai') settings.activeApiKey = settings.apiKey_openai;
        }

        if (newLang || newProvider) {
            console.log("Settings changed. Resetting translations...", newLang, newProvider);

            // Only proceed if settings exist (video loaded)
            if (!settings) return;

            // Update local settings object
            if (newLang) settings.targetLang = newLang;
            if (newProvider) settings.provider = newProvider;

            if (currentSubtitleUrl) {
                // 1. Clear Cache for this URL
                chrome.storage.local.remove(currentSubtitleUrl, () => {
                    console.log("Check cleared for", currentSubtitleUrl);
                });

                // 2. Reset State
                dualCues.forEach(c => c.translatedText = "Translating");
                translatedUntilTime = 0;
                isFetchingTranslation = false; // ensure we aren't blocked

                // 3. Clear UI immediately
                subtitleLineTranslated.innerText = "Translating...";

                // 4. Trigger Re-translation
                // Small delay to ensure state settles? Not really needed JS is single threaded usu.
                translateMore(null, 120);
            }
        }
    }
});
