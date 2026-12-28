// Connection to the database (Supabase).
// Leave both values empty to run in DEMO mode (data stays in this browser only).
// See README.md, step 3, for where to find these two values.
// The database address is also in vercel.json (the Content-Security-Policy header, connect-src):
// change it there too, or the browser refuses to talk to the new one.
window.APP_CONFIG = {
  SUPABASE_URL: "https://wjjqcvhxvtapneayeihq.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_iSMGS_XcMa4DxY1FHbwu8w_IrVYmz3r",
  SITE_NAME: "Aoun Station",
  // The portal that signs people in once for all the apps. This site must then be opened on
  // generators.<that domain>. Leave empty to always use this site's own login page.
  PORTAL_URL: "https://station-aoun.com",
  PORTAL_LOCAL_URL: "http://aoun.localhost:4321", // only for trying the shared login on this computer
};
