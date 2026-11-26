# Creative Diversity Lab

A free, private checker for ad creatives. Drop in the videos and images you plan to run and it finds near-duplicates, estimates how varied the batch is, shows which angles and audiences you have not tried, checks spend concentration from an Ads Manager CSV, and writes a plan for the next batch.

Everything runs in the browser tab. No upload, no account, no tracking, no network requests. It ships as a web page, a Chrome extension and this repo.

Live page and full explanation: https://vaghelabhavesh.com/creative-diversity-lab.html
Guide: [Meta creative diversity: what it means and how to check your ads before launch](https://vaghelabhavesh.com/blog/meta-creative-diversity-check-before-launch.html)

> The score is this tool's own estimate of how different your creatives look. It is not Meta's creative diversity rating, for which I could not find a published method. Not affiliated with Meta.

## Run it

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8000
```

Then visit http://localhost:8000 and press "Try a sample set".

## Install the Chrome extension

1. Open `chrome://extensions` and switch on Developer mode.
2. Choose "Load unpacked" and select the `extension` folder.
3. Click the toolbar icon to open the Lab in a tab.

The extension asks for no permissions. Its content security policy blocks network requests.

## How it works

Each video is read at eight moments (three in the first two seconds, five across the rest). Each image is read once. The centre square of every frame is reduced to 32 by 32 pixels and turned into four fingerprints.

| Fingerprint | Weight in frame likeness |
| --- | --- |
| 16x16 greyscale picture, compared by correlation | 30% |
| 64-colour histogram, compared by intersection | 25% |
| 64-bit brightness difference hash | 20% |
| 4x4 map of brightness and edge strength | 25% |

Two videos score 35% on their opening frames and 65% on their body frames, where each frame is matched to its closest frame in the other video. Creatives are merged into concept groups by average linkage, stopping at a sensitivity threshold (0.72 by default, adjustable in the page).

The diversity estimate is a weighted mix of five parts, each scored 0 to 100:

| Part | Weight |
| --- | --- |
| Concept groups, as an effective number of equal-sized groups against a target (default 8) | 50% |
| Opening variety (same measure on the first seconds) | 20% |
| Format mix (aspect ratio and video or image) | 15% |
| Length mix (video lengths, left out with fewer than two videos) | 10% |
| Colour mix | 5% |

Low is under 40, Medium is 40 to 69 and High is 70 or more. The weights, bands and thresholds are choices made for this tool. They are not Meta's.

On generated test images (see `test/calib.js`), a headline change scores about 0.95, a colour change about 0.92, a different layout in the same palette about 0.5 and unrelated ads about 0.15.

## Limits

- It does not know how Meta compares creatives.
- It reads the centre square of each frame, so 9:16 and 1:1 exports of one ad can look different to it.
- It does not read words or hear audio. Angles and audiences are tagged by hand.
- Your browser must be able to decode the file. HEVC and ProRes often fail in Chrome. Export H.264 MP4.
- A higher score is a checklist result, not a prediction of delivery or results.

## Develop

No build step and no dependencies. The code is `app.js` and `app.css`. Tests use Playwright:

```
node test/calib.js     # similarity calibration on synthetic creatives
node test/run.js       # end-to-end run with the sample set, tags and spend CSV
```

## Licence

MIT. See `LICENSE`. Made by [Bhavesh Vaghela](https://vaghelabhavesh.com/), a motion designer and short-form video editor in Rajkot, India.

## More free tools

All tools are free, open source and run on your device: see [the full list](https://vaghelabhavesh.com/free-tools.html) or [the collection on GitHub](https://github.com/beliveedits/free-video-and-ad-tools).

- [Silence Cutter](https://github.com/beliveedits/silence-cutter): Finds pauses in a recording and exports a cut list for Premiere Pro, DaVinci Resolve or ffmpeg.
- [Beat Marker](https://github.com/beliveedits/beat-marker): Finds the tempo and every beat of a song and exports markers for After Effects, DaVinci Resolve and caption tracks.
- [Loudness Check](https://github.com/beliveedits/loudness-check): Measures LUFS, true peak and loudness range of a video or audio file, compares it with platform levels and gives an ffmpeg fix.
- [Subtitle Fixer](https://github.com/beliveedits/subtitle-fixer): Fixes overlaps, long lines and fast subtitles in SRT and VTT files, retimes them, and converts between formats.
- [Video Review Notes](https://github.com/beliveedits/video-review-notes): Add frame-accurate notes to a video with one key, then export markers for After Effects and Resolve or an email-ready list.
- [Easing Lab](https://github.com/beliveedits/easing-lab): Edit cubic-bezier easing curves and springs, and copy them as CSS, GSAP, Remotion, Lottie or After Effects keyframe values.
- [Frame Grabber](https://github.com/beliveedits/frame-grabber): Grab frames from a video at intervals or exact times, auto-pick the best thumbnails, and download a ZIP or a contact sheet.
- [Ad Copy Checker](https://github.com/beliveedits/ad-copy-checker): Count ad headline and text length for Google, Meta, LinkedIn and TikTok, see where each platform cuts it off, and check lists.
- [Ad Namer](https://github.com/beliveedits/ad-namer): Generate consistent ad names in bulk, add UTM tracking links, copy Meta URL parameters, and check names you already have.
- [Ad Test Planner](https://github.com/beliveedits/ad-test-planner): Plan an ad A/B test: visitors per version, cost and days. Check results with p-values and ranges, and see why peeking misleads.
- [SaaS Metrics Lab](https://github.com/beliveedits/saas-metrics-lab): Work out MRR, NRR, churn, quick ratio, LTV, CAC payback, runway and burn multiple, with every formula shown. Nothing is saved.
- [Creative Diversity Lab](https://github.com/beliveedits/creative-diversity-lab): Check how different your ad creatives really are before you spend.
- [Safe Zone Overlay](https://github.com/beliveedits/safe-zone-overlay): Draws the Reels, TikTok and Shorts safe-zone margins over any video preview.
- [Deskhand](https://github.com/beliveedits/deskhand): Give your laptop a command and it does it. Voice and text, no cloud, no AI model.
