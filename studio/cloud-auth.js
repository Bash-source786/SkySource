/* SkySource cloud identity and cross-device project sync. */
(() => {
  const SUPABASE_URL = "https://vemddzmdagamlvbiorvq.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_XsLp4pxDieJwV3F9M_5tpQ_hd4nXCzF";
  const client = window.supabase && window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  const $ = id => document.getElementById(id);
  if (!client) { $("cloudStatus").textContent = "Cloud sign-in could not load. Refresh the page."; return; }
  let user = null, lastUserId = null, timer = null, signupMode = false, signupEnabled = true, syncing = false, syncQueued = false;
  const uuid = () => crypto.randomUUID();
  function status(value) { $("cloudStatus").textContent = value; }
  function showError(value) { $("authError").textContent = value || ""; }
  async function loadAuthSettings() {
    const notice = $("authSetupNotice");
    try {
      const response = await fetch(SUPABASE_URL + "/auth/v1/settings", { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } });
      if (!response.ok) throw new Error("Could not check sign-up settings.");
      const settings = await response.json();
      if (settings.disable_signup === true) {
        signupEnabled = false;
        refreshAccount();
        notice.textContent = "New account registration is currently disabled for this Supabase project.";
        notice.classList.remove("hidden");
      } else if (settings.external?.email === false) {
        signupEnabled = false;
        refreshAccount();
        notice.textContent = "Email sign-in is disabled for this Supabase project.";
        notice.classList.remove("hidden");
      } else if (settings.mailer_autoconfirm !== true) {
        notice.textContent = "Email verification is enabled. If this project has not been configured with custom SMTP, Supabase's default mailer only delivers confirmation emails to project-team addresses. Public sign-ups need a working SMTP sender.";
        notice.classList.remove("hidden");
      }
    } catch {
      notice.textContent = "Could not verify account sign-up settings. If confirmation emails are required, make sure the project has a working SMTP sender.";
      notice.classList.remove("hidden");
    }
  }
  function refreshAccount() {
    $("accountOpen").textContent = user ? (user.email || "Account") : "Sign in";
    $("authSignOut").classList.toggle("hidden", !user);
    $("authMode").classList.toggle("hidden", !!user || !signupEnabled);
    $("authSubmit").classList.toggle("hidden", !!user);
    $("authEmail").disabled = !!user;
    $("authPassword").disabled = !!user;
    $("accountTitle").textContent = user ? "You're signed in." : "Your workspace, everywhere.";
    if (!user) status("Projects are stored on this device until you sign in.");
  }
  async function pullProjects(owner) {
    const {data:workspaces,error} = await client.from("skysource_workspaces").select("id,name,created_at").eq("owner_id",owner).order("created_at",{ascending:true});
    if (error) throw error;
    const result = [];
    for (const w of (workspaces || [])) {
      const [agentsR,convR,filesR] = await Promise.all([
        client.from("skysource_agents").select("id,name,instructions,model_provider,model_name,model_endpoint").eq("workspace_id",w.id).eq("owner_id",owner).order("created_at",{ascending:true}).limit(1),
        client.from("skysource_conversations").select("id,title").eq("workspace_id",w.id).eq("owner_id",owner).order("created_at",{ascending:true}).limit(1),
        client.from("skysource_files").select("path,content,updated_at,deleted_at").eq("workspace_id",w.id).eq("owner_id",owner)
      ]);
      if (agentsR.error) throw agentsR.error;
      if (convR.error) throw convR.error;
      if (filesR.error) throw filesR.error;
      const agent = agentsR.data && agentsR.data[0], conv = convR.data && convR.data[0];
      let memory = null;
      if(agent){
        const memoryR = await client.from("skysource_memories").select("id,content").eq("agent_id",agent.id).eq("owner_id",owner).order("created_at",{ascending:true}).limit(1);
        if(memoryR.error)throw memoryR.error;
        memory = memoryR.data && memoryR.data[0] || null;
      }
      const files = {}, fileMeta = {}, deletedFiles = {};
      for (const file of filesR.data || []) {
        const updatedAt = Date.parse(file.updated_at || "") || Date.now();
        if (file.deleted_at) deletedFiles[file.path] = { deletedAt: Date.parse(file.deleted_at) || updatedAt, content: null };
        else {
          files[file.path] = file.content;
          fileMeta[file.path] = { updatedAt, lastSyncedAt: updatedAt };
        }
      }
      let messages = [];
      if (conv) {
        const m = await client.from("skysource_messages").select("id,role,content,created_at").eq("conversation_id",conv.id).eq("owner_id",owner).order("created_at",{ascending:true}).limit(500);
        if (m.error) throw m.error;
        messages = m.data || [];
      }
      result.push({id:w.id,name:w.name,files,fileMeta,deletedFiles,messages,created:Date.parse(w.created_at)||Date.now(),agentId:agent&&agent.id,agentName:agent&&agent.name,agentInstructions:agent&&agent.instructions,modelProvider:agent&&agent.model_provider,modelName:agent&&agent.model_name,modelEndpoint:agent&&agent.model_endpoint,memoryId:memory&&memory.id,agentMemory:memory&&memory.content,conversationId:conv&&conv.id});
    }
    return result;
  }
  async function syncProject(p) {
    if (!user) return;
    p.agentId = p.agentId || uuid();
    p.conversationId = p.conversationId || uuid();
    p.fileMeta = p.fileMeta || {};
    p.deletedFiles = p.deletedFiles || {};
    const owner_id = user.id;
    let cfg = {};
    try { cfg = JSON.parse(localStorage.getItem("skysource.studio.settings.v1") || "{}"); } catch {}
    const rows = [
      ["skysource_workspaces",{id:p.id,owner_id,name:String(p.name||"Untitled project").slice(0,80),updated_at:new Date().toISOString()},"id"],
      ["skysource_agents",{id:p.agentId,workspace_id:p.id,owner_id,name:String(p.agentName||"SkySource Agent").slice(0,60),instructions:p.agentInstructions||"",model_provider:p.modelProvider||cfg.provider||"openrouter",model_name:p.modelName||cfg.model||"openrouter/free",model_endpoint:p.modelEndpoint||cfg.endpoint||null},"id"],
      ["skysource_conversations",{id:p.conversationId,workspace_id:p.id,agent_id:p.agentId,owner_id,title:"Project conversation"},"id"]
    ];
    for (const [table,row,key] of rows) { const {error}=await client.from(table).upsert(row,{onConflict:key}); if(error)throw error; }
    p.memoryId = p.memoryId || uuid();
    const {error:memoryError} = await client.from("skysource_memories").upsert({id:p.memoryId,workspace_id:p.id,agent_id:p.agentId,owner_id,content:String(p.agentMemory||"").slice(0,8000)},{onConflict:"id"});
    if(memoryError)throw memoryError;

    const {data:remoteRows,error:remoteError}=await client.from("skysource_files").select("path,content,updated_at,deleted_at").eq("workspace_id",p.id).eq("owner_id",owner_id);
    if(remoteError)throw remoteError;
    const remoteMap = new Map((remoteRows||[]).map(file=>[file.path,file]));
    const mergedFiles = {}, mergedMeta = {}, nextDeleted = {}, upsertRows = [], deletePaths = [], conflicts = [];
    const paths = new Set([...Object.keys(p.files||{}),...remoteMap.keys(),...Object.keys(p.deletedFiles||{})]);
    for(const path of paths){
      const remote=remoteMap.get(path);
      const localExists=Object.prototype.hasOwnProperty.call(p.files||{},path);
      const localMeta=p.fileMeta[path]||{};
      const localUpdated=Number(localMeta.updatedAt||0);
      const lastSynced=Number(localMeta.lastSyncedAt||0);
      const localDeleted=p.deletedFiles[path];
      const remoteUpdated=remote?Date.parse(remote.updated_at||"")||0:0;
      if(localDeleted){
        const deletedAt=Number(localDeleted.deletedAt||Date.now());
        if(remote&&!remote.deleted_at&&remoteUpdated>deletedAt){
          mergedFiles[path]=remote.content;
          mergedMeta[path]={updatedAt:remoteUpdated,lastSyncedAt:remoteUpdated};
        }else{
          if(remote&&!remote.deleted_at)deletePaths.push(path);
          nextDeleted[path]={deletedAt,content:localDeleted.content??null};
        }
        continue;
      }
      if(remote&&remote.deleted_at){
        const remoteDeleted=Date.parse(remote.deleted_at)||remoteUpdated;
        if(localExists&&localUpdated>remoteDeleted){
          mergedFiles[path]=p.files[path];
          mergedMeta[path]={updatedAt:localUpdated,lastSyncedAt:remoteDeleted};
          upsertRows.push({path,content:p.files[path]});
        }else nextDeleted[path]={deletedAt:remoteDeleted,content:null};
        continue;
      }
      if(localExists&&remote){
        const localChanged=localUpdated>lastSynced;
        const remoteChanged=remoteUpdated>lastSynced;
        if(remoteChanged&&!localChanged){
          mergedFiles[path]=remote.content;
          mergedMeta[path]={updatedAt:remoteUpdated,lastSyncedAt:remoteUpdated};
        }else if(remoteChanged&&localChanged&&remoteUpdated>localUpdated){
          const conflictPath=(path.slice(0,175)+".conflict-local-"+Date.now());
          mergedFiles[conflictPath]=p.files[path];
          mergedMeta[conflictPath]={updatedAt:Date.now(),lastSyncedAt:0};
          upsertRows.push({path:conflictPath,content:p.files[path]});
          conflicts.push(conflictPath);
          mergedFiles[path]=remote.content;
          mergedMeta[path]={updatedAt:remoteUpdated,lastSyncedAt:remoteUpdated};
        }else{
          mergedFiles[path]=p.files[path];
          mergedMeta[path]={updatedAt:localUpdated||remoteUpdated,lastSyncedAt:remoteUpdated};
          if(localChanged){
            if(remoteChanged){
              const conflictPath=path.slice(0,175)+".conflict-remote-"+Date.now();
              mergedFiles[conflictPath]=remote.content;
              mergedMeta[conflictPath]={updatedAt:Date.now(),lastSyncedAt:0};
              upsertRows.push({path:conflictPath,content:remote.content});
              conflicts.push(conflictPath);
            }
            upsertRows.push({path,content:p.files[path]});
          }
        }
      }else if(localExists&&!remote){
        mergedFiles[path]=p.files[path];
        mergedMeta[path]={updatedAt:localUpdated||Date.now(),lastSyncedAt:0};
        upsertRows.push({path,content:p.files[path]});
      }else if(!localExists&&remote){
        mergedFiles[path]=remote.content;
        mergedMeta[path]={updatedAt:remoteUpdated,lastSyncedAt:remoteUpdated};
      }
    }
    p.files=mergedFiles;
    p.fileMeta=mergedMeta;
    p.deletedFiles=nextDeleted;
    const stamp=new Date().toISOString();
    const rowsToWrite=upsertRows.map(file=>({workspace_id:p.id,owner_id,path:file.path,content:String(file.content),deleted_at:null,updated_at:stamp}));
    if(rowsToWrite.length){
      const {data:written,error}=await client.from("skysource_files").upsert(rowsToWrite,{onConflict:"workspace_id,path"}).select("path,updated_at");
      if(error)throw error;
      for(const file of written||[]){
        const updated=Date.parse(file.updated_at)||Date.now();
        p.fileMeta[file.path]={updatedAt:updated,lastSyncedAt:updated};
        delete p.deletedFiles[file.path];
      }
    }
    if(deletePaths.length){
      const {data:deleted,error}=await client.from("skysource_files").update({deleted_at:stamp,updated_at:stamp}).eq("workspace_id",p.id).eq("owner_id",owner_id).in("path",deletePaths).select("path,deleted_at");
      if(error)throw error;
      for(const file of deleted||[])p.deletedFiles[file.path]={deletedAt:Date.parse(file.deleted_at)||Date.now(),content:null};
    }
    if(window.SkySourceStudio.saveLocal)window.SkySourceStudio.saveLocal();
    if(window.SkySourceStudio.refreshFiles)window.SkySourceStudio.refreshFiles();
    if(conflicts.length)window.SkySourceStudio.toast("Concurrent edit saved as a conflict copy: "+conflicts[0]);
    const messageRows=(p.messages||[]).map(m=>({id:m.id||(m.id=uuid()),conversation_id:p.conversationId,workspace_id:p.id,owner_id,role:["user","assistant","system","tool"].includes(m.role)?m.role:"assistant",content:String(m.content||""),created_at:m.created_at||new Date().toISOString()}));
    if(messageRows.length){const {error}=await client.from("skysource_messages").upsert(messageRows,{onConflict:"id"});if(error)throw error;}
  }
  async function syncAll() {
    if(!user)return;
    if(syncing){syncQueued=true;return;}
    syncing=true;
    try {
      do {
        syncQueued=false;
        status("Saving your cloud workspace…");
        for(const p of window.SkySourceStudio.getProjects()) await syncProject(p);
        status("Synced · available on your other devices");
      } while(syncQueued&&user);
    } catch(e) {
      syncQueued=false;
      status("Sync needs attention: "+(e.message||"unknown error"));
      console.error("SkySource sync error",e);
    } finally { syncing=false; }
  }
  async function handleSession(session) {
    const next=session && session.user || null, id=next && next.id || null;
    user=next; refreshAccount();window.dispatchEvent(new CustomEvent("skysource:auth",{detail:{user:next}}));
    if(id===lastUserId)return;
    lastUserId=id;
    if(!next){window.SkySourceStudio.applyCloudProjects("",[]);return;}
    status("Loading your cloud workspace…");
    try {
      const remote=await pullProjects(next.id);
      window.SkySourceStudio.applyCloudProjects(next.id,remote);
      await syncAll();
    } catch(e) {
      status("Cloud connection error: "+(e.message||"unknown error"));
      showError(e.message||"Could not load cloud projects.");
    }
  }
  $("accountOpen").addEventListener("click",()=>{$("accountModal").classList.remove("hidden");showError("");});
  $("accountClose").addEventListener("click",()=>$("accountModal").classList.add("hidden"));
  $("accountModal").addEventListener("click",e=>{if(e.target===$("accountModal"))$("accountModal").classList.add("hidden");});
  $("authMode").addEventListener("click",()=>{
    signupMode=!signupMode;
    $("authMode").textContent=signupMode?"I already have an account":"Create an account";
    $("authSubmit").textContent=signupMode?"Create account":"Sign in";
    $("authPassword").autocomplete=signupMode?"new-password":"current-password";
    showError("");
  });
  $("authSubmit").addEventListener("click",async()=>{
    showError("");
    const email=$("authEmail").value.trim(),password=$("authPassword").value;
    if(!email||!password){showError("Enter your email and password.");return;}
    if(password.length<8){showError("Use a password with at least 8 characters.");return;}
    $("authSubmit").disabled=true;
    try {
      if(signupMode){
        const {data,error}=await client.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}});
        if(error)throw error;
        if(!data.session){showError("Check your email for a confirmation link, then return here and sign in.");return;}
      } else {
        const {error}=await client.auth.signInWithPassword({email,password});
        if(error)throw error;
      }
      $("accountModal").classList.add("hidden");
    } catch(e) { showError(e.message||"Authentication failed."); }
    finally { $("authSubmit").disabled=false; $("authSubmit").textContent=signupMode?"Create account":"Sign in"; }
  });
  loadAuthSettings();
  $("authSignOut").addEventListener("click",async()=>{
    const {error}=await client.auth.signOut();
    if(error)showError(error.message);else $("accountModal").classList.add("hidden");
  });

  window.SkySourceCloud = {
    getUser: () => user,
    getSession: async () => {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      return data.session;
    },
    invoke: async (route, payload = {}, method = "POST") => {
      const session = await window.SkySourceCloud.getSession();
      if (!session) throw new Error("Sign in to use SkySource cloud features.");
      const url = SUPABASE_URL + "/functions/v1/skysource-runtime/" + String(route).replace(/^\/+/, "");
      const response = await fetch(method === "GET" ? url + (payload.query || "") : url, {
        method,
        headers: { authorization: "Bearer " + session.access_token, "content-type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "SkySource cloud request failed (" + response.status + ").");
      return data;
    },
    syncNow: async () => { if (user) await syncAll(); },
    refreshProject: async () => {
      if (!user) throw new Error("Sign in to refresh your cloud workspace.");
      const remote = await pullProjects(user.id);
      window.SkySourceStudio.applyCloudProjects(user.id, remote);
      await syncAll();
    },
  };

  window.addEventListener("skysource:changed",()=>{
    if(!user)return;
    clearTimeout(timer);
    timer=setTimeout(syncAll,1200);
  });
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&user)syncAll();});
  client.auth.onAuthStateChange((event,session)=>{setTimeout(()=>handleSession(session),0);});
  client.auth.getSession().then(({data,error})=>{
    if(error){status("Auth unavailable: "+error.message);return;}
    handleSession(data.session);
  });
})();