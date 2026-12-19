/* Supabase-backed identity for the SkySource runtime UI. */
(() => {
  const $ = id => document.getElementById(id);
  const URL = "https://vemddzmdagamlvbiorvq.supabase.co";
  const KEY = "sb_publishable_XsLp4pxDieJwV3F9M_5tpQ_hd4nXCzF";
  const client = window.supabase?.createClient(URL, KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  let signup = false, session = null;
  const open = () => { $("authModal").classList.remove("hidden"); $("authError").textContent = ""; };
  const close = () => $("authModal").classList.add("hidden");
  async function getToken() {
    if (!client) return "";
    const { data } = await client.auth.getSession();
    session = data.session || null;
    return session?.access_token || "";
  }
  function render() {
    $("accountBtn").textContent = session?.user?.email || "Sign in";
    $("authTitle").textContent = session ? "Signed in to SkySource" : "Your SkySource account";
    $("authSignOut").classList.toggle("hidden", !session);
    $("authMode").classList.toggle("hidden", !!session);
    $("authSubmit").classList.toggle("hidden", !!session);
    $("authEmail").disabled = !!session;
    $("authPassword").disabled = !!session;
  }
  $("accountBtn").addEventListener("click", open);
  $("authClose").addEventListener("click", close);
  $("authModal").addEventListener("click", e => { if (e.target === $("authModal")) close(); });
  $("authMode").addEventListener("click", () => {
    signup = !signup;
    $("authMode").textContent = signup ? "I already have an account" : "Create an account";
    $("authSubmit").textContent = signup ? "Create account" : "Sign in";
    $("authPassword").autocomplete = signup ? "new-password" : "current-password";
    $("authError").textContent = "";
  });
  $("authSubmit").addEventListener("click", async () => {
    const email = $("authEmail").value.trim(), password = $("authPassword").value;
    $("authError").textContent = "";
    if (!email || password.length < 8) { $("authError").textContent = "Enter a valid email and a password of at least 8 characters."; return; }
    $("authSubmit").disabled = true;
    try {
      const result = signup
        ? await client.auth.signUp({ email, password })
        : await client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (signup && !result.data.session) {
        $("authError").textContent = "Check your email for a confirmation link, then sign in.";
        return;
      }
      session = result.data.session || null;
      render();
      if (session) close();
    } catch (error) { $("authError").textContent = error.message || "Authentication failed."; }
    finally { $("authSubmit").disabled = false; $("authSubmit").textContent = signup ? "Create account" : "Sign in"; }
  });
  $("authSignOut").addEventListener("click", async () => {
    const { error } = await client.auth.signOut();
    if (error) $("authError").textContent = error.message;
    else { session = null; render(); close(); window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: false } })); }
  });
  client?.auth.onAuthStateChange((_event, next) => {
    session = next || null; render();
    window.dispatchEvent(new CustomEvent("skysource:session", { detail: { signedIn: !!session } }));
  });
  const ready = client ? client.auth.getSession().then(({ data }) => { session = data.session || null; render(); return session; }) : Promise.resolve(null);
  window.SkySourceAuth = { ready, open, getToken };
  if (!client) $("authError").textContent = "The account service could not load. Refresh and try again.";
})();
