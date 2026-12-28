// Starts the site once every file above it in index.html is loaded.
// A file of its own because the site's Content-Security-Policy (vercel.json) refuses any script
// written in a page.
App.boot();
