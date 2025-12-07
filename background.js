// Background service worker for ARDLin

// Listen for subtitle requests
chrome.webRequest.onBeforeRequest.addListener(
    function (details) {
        if (details.url.includes("player-service/subtitle/ebutt") || details.url.includes(".vtt")) {
            console.log("Subtitle request intercepted:", details.url);

            // Notify content script about the subtitle URL
            if (details.tabId !== -1) {
                chrome.tabs.sendMessage(details.tabId, {
                    type: "SUBTITLE_URL_FOUND",
                    url: details.url
                }).catch(() => { }); // Ignore errors if tab is not ready
            }
        }
    },
    { urls: ["*://api.ardmediathek.de/player-service/subtitle/ebutt/*", "*://*.ardmediathek.de/*"] }
);

// Translation Handler
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === "TRANSLATE_CHUNKS") {
        translateChunks(request.chunks, request.apiKey, request.targetLang, request.provider)
            .then(translatedChunks => {
                sendResponse({ success: true, translatedChunks: translatedChunks });
            })
            .catch(err => {
                sendResponse({ success: false, error: err.message });
            }); return true; // Keep channel open for async response
    }
});

async function translateChunks(chunks, apiKey, targetLang, provider) {
    // 1. Explicit Free Provider Selection
    if (provider === "free-google") {
        return translateFree(chunks, targetLang);
    }

    // 2. Missing API Key Fallback
    if (!apiKey) {
        return translateFree(chunks, targetLang);
    }

    // 1. Prepare Text
    const originalText = chunks.map(c => `[${c.start}-${c.end}] ${c.text}`).join("\n###\n");

    const systemPrompt = `You are a professional subtitle translator.
Translate the following German subtitles to ${targetLang}.
Keep the meaning, tone, and brevity.
The input format is "[timestamp] text".
The output format must be EXACTLY the same "[timestamp] translated_text".
Maintain the "###" separator between lines.
Do not add any intro or outro.`;

    try {
        let content = "";

        // --- PROVIDER LOGIC ---

        if (provider === "gemini") {
            // Google Gemini API - Using 1.5 Flash (Latest)
            const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro-latest:generateContent?key=${apiKey}`;
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contents: [{
                        parts: [{
                            text: systemPrompt + "\n\nInput:\n" + originalText
                        }]
                    }]
                })
            });
            const data = await response.json();
            if (data.error) throw new Error(data.error.message || "Gemini Error");
            // Gemini response structure
            content = data.candidates && data.candidates[0].content.parts[0].text;

        } else if (provider === "deepseek") {
            // DeepSeek API (OpenAI Compatible)
            // Endpoint: https://api.deepseek.com/chat/completions
            // Model: deepseek-chat
            const response = await fetch("https://api.deepseek.com/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: "deepseek-chat",
                    messages: [
                        { role: "system", content: systemPrompt },
                        { role: "user", content: originalText }
                    ],
                    temperature: 0.3
                })
            });
            const data = await response.json();
            if (data.error) throw new Error(data.error.message || "DeepSeek Error");
            content = data.choices[0].message.content;

        } else {
            // Default: OpenAI
            const response = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: "gpt-4o-mini", // Cost effective
                    messages: [
                        { role: "system", content: systemPrompt },
                        { role: "user", content: originalText }
                    ],
                    temperature: 0.3
                })
            });
            const data = await response.json();
            if (data.error) throw new Error(data.error.message || "OpenAI Error");
            content = data.choices[0].message.content;
        }

        // --- PARSING RESPONSE ---

        if (!content) return [];

        const lines = content.split("###").map(l => l.trim()).filter(l => l);

        return lines.map(line => {
            // Extract timestamp and text: "[12.5-14.0] Hello World"
            const match = line.match(/^\[([\d\.]+)-([\d\.]+)\]\s+(.*)/);
            if (match) {
                return {
                    start: parseFloat(match[1]),
                    end: parseFloat(match[2]),
                    translatedText: match[3]
                };
            }
            return null;
        }).filter(c => c !== null);

    } catch (error) {
        console.error("Translation API Error:", error);
        throw error; // Propagate error to trigger retry logic
    }
}

async function translateFree(chunks, targetLang) {
    // Map ISO language names to codes
    const langMap = {
        "English": "en",
        "Spanish": "es",
        "French": "fr",
        "German": "de",
        "Italian": "it",
        "Portuguese": "pt",
        "Dutch": "nl",
        "Polish": "pl",
        "Russian": "ru",
        "Turkish": "tr",
        "Arabic": "ar",
        "Chinese (Simplified)": "zh-CN",
        "Chinese (Traditional)": "zh-TW",
        "Japanese": "ja",
        "Korean": "ko",
        "Hindi": "hi",
        "Indonesian": "id",
        "Vietnamese": "vi",
        "Thai": "th",
        "Ukrainian": "uk",
        "Greek": "el",
        "Hebrew": "he",
        "Swedish": "sv",
        "Norwegian": "no",
        "Danish": "da",
        "Finnish": "fi",
        "Hungarian": "hu",
        "Czech": "cs",
        "Romanian": "ro",
        "Bulgarian": "bg",
        "Croatian": "hr",
        "Serbian": "sr",
        "Slovak": "sk",
        "Slovenian": "sl",
        "Estonian": "et",
        "Latvian": "lv",
        "Lithuanian": "lt",
        "Persian": "fa"
    };
    const tl = langMap[targetLang] || "en";

    // Prepare text with delimiter
    // Using a random delimiter that is unlikely to be in text
    const DELIM = " ||| ";
    const plainText = chunks.map(c => c.text).join(DELIM);

    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=de&tl=${tl}&dt=t&q=${encodeURIComponent(plainText)}`;

        const response = await fetch(url);
        const data = await response.json();

        // data[0] contains array of [translated_segment, original_segment, ...]
        // However, gtx often splits sentences. We need to reconstruct.
        // But since we sent one big blob, it might be returned as multiple segments.
        // We need to join them back and then split by our DELIM.

        if (!data || !data[0]) return [];

        const fullTranslatedText = data[0].map(segment => segment[0]).join("");

        // Split by delimiter (handling potential spacing issues added by GT)
        // GT often adds spaces around punctuation.
        const translatedLines = fullTranslatedText.split("|||");

        return chunks.map((chunk, i) => {
            let text = translatedLines[i] ? translatedLines[i].trim() : "";
            // Clean up leading/trailing punctuation if GT messed up the split
            return {
                start: chunk.start,
                end: chunk.end,
                translatedText: text
            };
        });

    } catch (error) {
        console.error("Free Translation Error:", error);
        throw error; // Propagate error to trigger retry logic
    }
}
