document.addEventListener('DOMContentLoaded', () => {
    const apiKeyInput = document.getElementById('apiKey');
    const targetLangSelect = document.getElementById('targetLang');
    const providerSelect = document.getElementById('provider');
    const fontSizeGermanInput = document.getElementById('fontSizeGerman');
    const fontSizeTranslatedInput = document.getElementById('fontSizeTranslated');
    const saveBtn = document.getElementById('saveBtn');
    const statusDiv = document.getElementById('status');

    let apiKeys = {
        openai: "",
        gemini: "",
        deepseek: ""
    };

    // Load saved settings
    chrome.storage.sync.get(
        ['apiKey_openai', 'apiKey_gemini', 'apiKey_deepseek', 'targetLang', 'provider', 'fontSizeGerman', 'fontSizeTranslated'],
        (items) => {
            // Load Keys
            apiKeys.openai = items.apiKey_openai || "";
            apiKeys.gemini = items.apiKey_gemini || "";
            apiKeys.deepseek = items.apiKey_deepseek || "";

            if (items.targetLang) targetLangSelect.value = items.targetLang;
            if (items.provider) providerSelect.value = items.provider;

            // Set initial input value based on loaded provider
            updateApiKeyInput(providerSelect.value);

            if (items.fontSizeGerman) fontSizeGermanInput.value = items.fontSizeGerman;
            if (items.fontSizeTranslated) fontSizeTranslatedInput.value = items.fontSizeTranslated;
        }
    );

    // Handle Provider Change
    providerSelect.addEventListener('change', (e) => {
        const newProvider = e.target.value;
        updateApiKeyInput(newProvider);
    });

    // Update input field and visibility
    function updateApiKeyInput(provider) {
        // Save current input to memory before switching (if we were previously editing another one)
        // Actually, simplified: just load the value for the selected provider from our memory object.
        // BUT we need to handle user typing. The input 'input' event should update the memory object.

        if (provider === 'free-google') {
            apiKeyInput.value = "";
            apiKeyInput.placeholder = "No API Key needed";
            apiKeyInput.disabled = true;
        } else {
            apiKeyInput.disabled = false;
            apiKeyInput.placeholder = `Enter ${provider.charAt(0).toUpperCase() + provider.slice(1)} API Key`;
            apiKeyInput.value = apiKeys[provider] || "";
        }
    }

    // Listen for typing to update memory object
    apiKeyInput.addEventListener('input', (e) => {
        const currentProvider = providerSelect.value;
        if (currentProvider !== 'free-google') {
            apiKeys[currentProvider] = e.target.value;
        }
    });

    saveBtn.addEventListener('click', () => {
        const provider = providerSelect.value;

        // Save to storage
        chrome.storage.sync.set({
            apiKey_openai: apiKeys.openai,
            apiKey_gemini: apiKeys.gemini,
            apiKey_deepseek: apiKeys.deepseek,
            targetLang: targetLangSelect.value,
            provider: provider,
            fontSizeGerman: fontSizeGermanInput.value,
            fontSizeTranslated: fontSizeTranslatedInput.value
        }, () => {
            statusDiv.style.display = 'block';
            setTimeout(() => {
                statusDiv.style.display = 'none';
            }, 2000);
        });
    });
});
