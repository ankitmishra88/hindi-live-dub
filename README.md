# Hindi Live Dub

A Brave / Chrome extension that listens to the English audio of the video you are
watching and speaks it in Hindi, with Hindi subtitles on the YouTube player.

## Install

Works in Brave, Chrome or Edge on a desktop computer (macOS, Windows or Linux).
The steps below use Brave on macOS; other browsers differ only in the extensions address.

### Step 1 (optional): Add a Hindi voice to your computer

By default the extension speaks with an online Hindi voice and needs nothing installed, so you can
skip this step. Add a system voice if you want it to work as a backup, want a male voice, or prefer
not to send the Hindi text to Google for speaking.

**macOS**

1. Open **System Settings** → **Accessibility** → **Spoken Content**.
2. Next to **System Voice**, open the menu and choose **Manage Voices…**.
3. Find **Hindi**, tick a voice (for example *Lekha*; add a male voice too if one is listed) and wait for the download.
4. Quit Brave completely (**Brave → Quit Brave**, or ⌘Q) and open it again so it sees the new voice.

**Windows**: Settings → Time & language → Language & region → Add a language → Hindi, with
**Text-to-speech** ticked. Then restart the browser.

### Step 2: Download the extension

1. Open [`download/hindi-live-dub.zip`](download/hindi-live-dub.zip) in this repository.
2. Click the **Download raw file** button (the download arrow at the top right of the file view).
3. Double-click the downloaded zip to unzip it. You get a folder called `extension`.
4. Move the `extension` folder somewhere permanent, such as `Documents/hindi-live-dub/`.
   The browser loads it from there every time, so do not delete it or leave it in Downloads if you clean that folder.

### Step 3: Load it into Brave

1. Type `brave://extensions` in the address bar and press Enter
   (Chrome: `chrome://extensions`, Edge: `edge://extensions`).
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked** (top left).
4. Select the `extension` folder from Step 2 (the folder that contains `manifest.json`) and click **Select**.
5. *Hindi Live Dub* appears in the list. Click the puzzle-piece icon in the toolbar and the pin
   next to *Hindi Live Dub* so its button stays visible.

### Step 4: First use

1. Open any YouTube video and start playing it.
2. Click the *Hindi Live Dub* button in the toolbar, then **Start · शुरू करें**.
3. The first time, the popup shows *Getting the speech model ready…* while it downloads the
   speech-recognition model (roughly 200 MB). Keep the popup closed or open; it continues either way.
   Later starts take only a few seconds.
4. The Hindi voice and subtitles start a few seconds after someone speaks. Press **Stop** in the
   same popup to end dubbing.

### Updating to a new version

1. Download the new zip from Step 2 and replace the old `extension` folder with the new one (same location).
2. In `brave://extensions`, click the circular reload arrow on the *Hindi Live Dub* card.
3. Reload any open YouTube tabs.

### Troubleshooting

| Problem | What to do |
|---|---|
| Voice says only words like "comma", "dot", "stop" | The computer's voice cannot read Hindi. Open **Settings**, choose *Online voice*, press **Test voice**, then Save. Version 1.1 also switches by itself after three such sentences. |
| Subtitles appear but no Hindi voice | Open **Settings** and press **Test voice**. With *Online voice* it needs internet access to Google; with the computer's voice a Hindi voice must be installed (Step 1) and Brave restarted. |
| Nothing happens on a video | Open the popup: *Sound* should move and *Pieces heard* should grow. If *cleared by pause/jump* keeps growing, or *Sound* stays silent, report those numbers. |
| Popup says *slow mode: no GPU* and the voice falls far behind | Choose the *Tiny* model in **Settings**, or close other heavy tabs. |
| Error mentioning the translation service | Google's free translation endpoint is rate-limiting. Wait a minute and press Start again. |
| No subtitles on YouTube | Reload the YouTube tab once after installing or updating the extension. |
| Original video sound is too quiet or too loud | Use the **Original English volume** slider in the popup. |
| "Load unpacked" is missing | Developer mode is off; switch it on (Step 3.2). |

## Using it

- **Timing**:
  - *Pause video for each sentence* (default): when the speaker pauses, the video is paused, the
    Hindi sentence is spoken, and the video continues. Picture and Hindi stay in step. Expect a
    second or two of silence before each Hindi sentence while it is translated, and watching takes
    about twice as long. Works on youtube.com; live streams and other sites use Live timing.
    If you press play yourself during such a pause, the extension leaves the video playing.
  - *Live*: the video keeps playing and the Hindi follows a few seconds behind.
- The popup shows what it is doing while it runs: the sound level, the last English sentence it
  heard, and how many pieces were spoken, skipped, or cleared by a pause or jump.
- **Original English volume**: how loud the original sound stays under the Hindi voice.
- **Hindi voice**: *Match the speaker* (default) listens to how high or low each speaker's voice is
  and answers with a female or male voice accordingly; a man's lines are also shown in yellow
  subtitles and a woman's in white. *Always female* / *Always male* fix the voice.
- **Match speaker's speed and tone** (default on): the Hindi voice's pitch is moved toward the
  speaker's own. With *Live* timing each Hindi sentence is also fitted to the time the speaker
  took; with *Pause* timing the **Hindi voice speed** slider sets the speed.
- **Pauses** (Live timing): the Hindi keeps the speaker's rhythm. Sentences start as far apart as the originals
  did, and a change of speaker always gets a clear gap. Pauses shrink when the dub is behind.
- Pausing, or jumping more than a few seconds in a recorded video, stops the Hindi voice; it resumes
  with what is said next. On live streams only pausing does this.
- With *Live* timing the Hindi voice runs a few seconds behind the picture. That is unavoidable
  when translating speech as it is spoken.
- It works on any tab with sound; subtitles appear only on youtube.com.

## Settings

- **Free mode** (default): speech is recognised on your computer (Whisper), translated with
  Google Translate's public endpoint, and spoken by a free Hindi voice. Nothing to pay.
  The recognised English text is sent to Google for translation.
- **Hindi voice comes from**: *Online voice* (default, Google's Hindi voice, the Hindi text is sent
  to Google) or *This computer's Hindi voice* (offline). If one is unavailable the other is used.
- **Test voice**: speaks a Hindi sentence with the chosen voice. You should hear a full sentence.
- **OpenAI mode**: paste your own API key for better recognition and translation. Audio pieces
  and text are sent to OpenAI and billed to your account. The model names are editable because
  OpenAI renames them over time. If OpenAI's voice call fails, the free Hindi voice is used.

## Build from source

```bash
npm install
```

```bash
node build.mjs
```

The loadable extension is written to `extension/`. `node build.mjs --test` plus
`node test/run.mjs` runs the end-to-end test in headless Chromium
(`SCENARIO=online|online-fail|system|system-fast|speakers|speakers-system|events|events-live|pause|pause-live|pause-userplay|pause-jump|pause-novoice`).

## Known limits

- No lip sync. Speakers are told apart only by pitch: two men, or two women, sound the same, and a
  man speaking in a high, excited voice can be given the female voice.
- Only speed and overall pitch follow the speaker; emotion and emphasis are not copied.
- With the online voice, a male speaker is the same voice shifted lower, not a different person.
- Loud music or several people talking at once reduce accuracy.
- Desktop only (Brave on Android/iOS does not run extensions).
