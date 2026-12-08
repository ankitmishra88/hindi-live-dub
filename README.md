# Hindi Live Dub

A Brave / Chrome extension that listens to the English audio of the video you are
watching and speaks it in Hindi, with Hindi subtitles on the YouTube player.

## Install (Brave on macOS)

1. **Add a Hindi voice to macOS** (once): System Settings → Accessibility → Spoken Content →
   System Voice → Manage Voices → Hindi → download *Lekha* (or any Hindi voice). Restart Brave.
2. Download [`download/hindi-live-dub.zip`](download/hindi-live-dub.zip) from this repository and unzip it.
3. Open `brave://extensions`, switch on **Developer mode**, click **Load unpacked** and choose
   the unzipped `extension` folder.
4. Open a YouTube video, click the extension icon (puzzle piece → Hindi Live Dub) and press **Start**.

The first Start downloads the speech-recognition model (roughly 200 MB). Later starts take a few seconds.

## Using it

- **Original English volume**: how loud the original sound stays under the Hindi voice.
- **Hindi voice (Female / Male)**: uses an installed Hindi voice of that kind. If no male Hindi voice
  is installed, the available voice is played at a lower pitch instead. You can also pick an exact
  voice in Settings.
- **Hindi voice speed**: the voice also speeds up by itself when it falls behind.
- Pausing or jumping in the video stops the Hindi voice; it resumes with what is said next.
- The Hindi voice runs a few seconds behind the picture. That is unavoidable when translating live speech.
- It works on any tab with sound; subtitles appear only on youtube.com.

## Settings

- **Free mode** (default): speech is recognised on your computer (Whisper), translated with
  Google Translate's public endpoint, and spoken by the macOS Hindi voice. Nothing to pay.
  The recognised English text is sent to Google for translation.
- **OpenAI mode**: paste your own API key for better recognition and translation. Audio pieces
  and text are sent to OpenAI and billed to your account. The model names are editable because
  OpenAI renames them over time. If OpenAI's voice call fails, the macOS Hindi voice is used.

## Build from source

```bash
npm install
```

```bash
node build.mjs
```

The loadable extension is written to `extension/`. `node build.mjs --test` plus
`node test/run.mjs` runs the end-to-end test in headless Chromium.

## Known limits

- No lip sync, one Hindi voice for every speaker.
- Loud music or several people talking at once reduce accuracy.
- Desktop only (Brave on Android/iOS does not run extensions).
