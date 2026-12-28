// Light or dark: the choice made with the switch of the menu, else the device decides.
// Loaded in the <head> of every page, before the styles, so a saved choice never flashes the
// other one. It is a file, not a script written in the page: the site's Content-Security-Policy
// (vercel.json) refuses any script written in a page.
try{var t=localStorage.getItem('generators_theme');if(t==='light'||t==='dark')document.documentElement.className=t}catch(e){}
