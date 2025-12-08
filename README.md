# ARDLin - ARD Mediathek Dual Subtitles

![screenshot](screenshot.png)

[Install Chrome Extension](https://chromewebstore.google.com/detail/ardlin/admjgnjpekelcfdgpjamnphhflaacdmf).

**ARDLin** is a Chrome Extension that adds AI-powered dual subtitles to videos on the [ARD Mediathek](https://www.ardmediathek.de/). It displays the original German subtitles alongside a real-time translation in your preferred language.

![ARDLin Icon](icons/icon128.png)

## Features

-   **Dual Subtitles**: Shows German and Translated subtitles simultaneously.
-   **Multi-Provider Support**: Choose your preferred AI backend:
    -   **OpenAI** (GPT-4o-mini)
    -   **Google Gemini**
    -   **DeepSeek** (V3)
    -   **Google Translate** (Free, No API Key required)
-   **Smart Caching**: Translations are cached locally for 7 days to save on API costs and speed up repeated viewing.
-   **Customizable UI**:
    -   Independent font size control for German and Translated text.
    -   Modern, Apple-style settings popup.
-   **Dynamic Switching**: Instantly switch languages or providers without reloading the page.

## Installation

Since this extension is in development (or "unpacked"), you need to install it manually:

1.  Clone or download this repository to your local machine.
2.  Open Google Chrome and navigate to `chrome://extensions`.
3.  Enable **Developer mode** in the top right corner.
4.  Click **Load unpacked**.
5.  Select the folder containing this project (the folder with `manifest.json`).

## Configuration & Usage

1.  **Open a Video**: Go to any video on [ARD Mediathek](https://www.ardmediathek.de/).
2.  **Open Settings**: Click the **ARDLin** extension icon in your toolbar.
3.  **Select Provider**:
    -   **Google Translate (Free)**: No setup required. Best for casual use.
    -   **OpenAI / Gemini / DeepSeek**: Select your provider and paste your **API Key**.
        -   *Note: Using LLMs provides higher quality, context-aware translations.*
4.  **Select Target Language**: Choose from over 35 supported languages.
5.  **Adjust Appearance**: Set your preferred font sizes for the top (German) and bottom (Translated) lines.
6.  **Save**: Click "Save Settings". The extension will immediately start translating.

## Supported Languages

ARDLin supports a wide range of languages including English, Spanish, French, Italian, Turkish, Russian, Chinese, Japanese, Arabic, and many European languages.

## Troubleshooting

-   **"Extension context invalidated"**: This happens if the extension is updated or reloaded while you have a video tab open. Simply **reload the video page** to fix it.
-   **Subtitles stuck on "..."**: This usually means the API is fetching. If it stays stuck, try seeking slightly backward or reloading the page.
-   **No Subtitles**: Ensure the video actually has German subtitles available (look for the `UT` icon in the player).

## Privacy

This extension stores your API keys locally in your browser's sync storage. It only communicates with:
1.  ARD Mediathek (to fetch subtitles).
2.  The API endpoint of your selected provider (OpenAI, Google, DeepSeek) to perform translation.
