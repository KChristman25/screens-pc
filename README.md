# Screens PC

Church presentation software for Windows (it also runs on a Mac), ported from
[Churchfront Screens](https://github.com/Churchfront/churchfront-screens). It reads and
writes the same library folder, so a library can be copied between a Mac running
Churchfront Screens and a PC running Screens PC.

## What it does (stage 1)

- Services (playlists) with headers, drag and drop from the library, and Next running on into the next item
- Songs and slides: type or paste words (`[Verse 1]` starts a section, a blank line starts a slide)
- Themes from the library, Looks (which layers and theme each screen shows)
- Any number of audience screens and stage displays, each on its own display or in a window
- Stage display: current and next words, section, clock, notes, stage message
- Pictures and videos on slides, theme backgrounds, dissolves
- The KJV Bible: type a reference, get slides
- A web remote: another computer (a Mac, a PC) or a phone opens `http://<this PC's address>:8090`
  in a browser and runs the show. Off until turned on in Settings; a PIN can be required.

## Running and building

```sh
npm install
npm start            # run it
npm test             # tests
npm run dist:win     # Windows installer in dist/ ("Screens PC Setup <version>.exe")
```

For development, `SCREENS_LIBRARY=<folder>` and `SCREENS_USERDATA=<folder>` point it at a
throwaway library and settings so a real one is never touched.

## Where things are

| | |
|---|---|
| `src/main/library.js` | The library format: show.json, Presentations/, Media/ |
| `src/main/live.js` | What is live, and every command that changes it |
| `src/main/remote.js` | The web remote's server |
| `src/main/main.js` | Windows, outputs, settings, edits |
| `src/shared/render.js` | Draws slides and stage displays |
| `src/renderer/` | The operator window and the output windows |
| `src/remote/` | The web remote page |

Which display each screen uses is kept in this computer's settings, not in show.json, so
a library shared with a Mac keeps each computer's own setup.

## License

Apache 2.0, as the project it comes from. See `LICENSE` and `NOTICE`.
