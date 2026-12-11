# Sandbox preview

This file exists only so the `sandbox-preview` branch can be opened as a pull
request against `main`.

The open pull request keeps a persistent Netlify Deploy Preview alive. That
preview is the "Try to break it" sandbox: it gets its own isolated Netlify
Database branch, so swaps and resets made there never touch the production
schedule on https://nox-guard.netlify.app.

Do not merge this pull request. Merging or closing it would remove the
persistent preview that judging uses.

This branch stays open so the isolated judging tests keep their Deploy Preview.
