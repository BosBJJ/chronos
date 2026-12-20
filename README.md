# Ultimate Timer

Focus, break, exercise and breathing timers on one page. No build step. A guide to each timer opens on your first visit and stays under **Help**.

## Run it on your computer

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://localhost:8765.

## Publish with GitHub Pages

1. Create a repository on GitHub and upload these files, keeping `index.html` at the top level.
2. In the repository, open **Settings > Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute or two, the page shows the site's address.

## Good to know

- Keep the tab open and the device awake, or no alerts can happen.
- On phones, the page must stay on screen. "Dim screen" shows a mostly black page and tries to keep the screen on.
- Favorites, custom timers and uploaded sounds are saved in your browser only.
- Uploaded sounds: up to 2 MB, and the first 10 seconds play.
- A YouTube video can be the sound for any step. Add several to play them in order. They repeat until the step ends, need internet, and may show ads. Some videos don't allow embedding, and browsers may block autoplay, in which case you hear a chime.

## Test

```bash
node --test
```
