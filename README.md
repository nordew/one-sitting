# One Sitting

A focus timer that needs no account. Set any time, work, and export the day as Markdown.

**[nordew.github.io/one-sitting](https://nordew.github.io/one-sitting/)**

![One Sitting running a 25 minute session](preview.png)

- Drag the scale or type a time: `25`, `1:30`, `1:30:00`.
- Sessions are saved with date, start, end and focused minutes. Cancelled ones are saved too, marked as cancelled.
- Export today in one click, or any earlier day from Sessions.

## Privacy

Sessions and notes live in your browser's local storage. The page loads only its own files, and its Content Security Policy blocks requests to anywhere else. The Ambient music and Excalidraw links open other sites only when you click them. GitHub hosts the page, so it sees visits like any web host.

Clearing site data deletes your sessions, and Safari may clear them after 7 days without a visit. Export what you want to keep.

## Limits

Phones pause web pages when the screen locks. The app keeps the screen on while the timer runs. If you lock it anyway, the session is still saved correctly, but the sound will not play.

## Run it

No build step. Serve the folder with `python3 -m http.server` and run the tests with `node --test`.

The typeface is [Geologica](https://github.com/googlefonts/geologica), under the [SIL Open Font License](geologica-OFL.txt).
