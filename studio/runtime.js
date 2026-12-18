/* SkySource cloud runtime controls. */
(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    connection: null,
    projects: [],
    credentials: [],
    taskId: null,
    taskCursor: 0,
    taskTimer: null,
    terminalId: null,
    terminalTimer: null,
    terminalStarting: false,
    browserTimer: null,
  };
  const cloud = () => window.SkySourceCloud;
  const current = () => window.SkySourceStudio && window.SkySourceStudio.getCurrent ? window.SkySourceStudio.getCurrent() : null;

  function notify(message) {
    if (window.SkySourceStudio && window.SkySourceStudio.toast) {
      window.SkySourceStudio.toast(message);
      return;
    }
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2600);
  }

  async function invoke(route, payload, method) {
    if (!cloud()) throw new Error("Cloud sign-in is not ready.");
    return await cloud().invoke(route, payload || {}, method || "POST");
  }

  function provider() {
    const p = current();
    if (p && p.modelProvider) return p.modelProvider;
    try { const s = JSON.parse(localStorage.getItem("skysource.studio.settings.v1") || "{}"); if (s.provider) return s.provider; } catch {}
    return $("provider") ? $("provider").value : "openrouter";
  }

  function savedProviderKey() {
    return state.credentials.find((item) => item.provider === provider());
  }

  function hasCloudComputer() {
    const c = state.connection;
    return Boolean(c && c.status === "connected" && c.project_id && c.environment_id);
  }

  function isCloudMode() {
    return Boolean(hasCloudComputer() && savedProviderKey());
  }

  function setRuntimeStatus(value) {
    const el = $("runtimeStatus");
    if (el) {
      const dot = el.querySelector("i");
      el.textContent = "";
      if (dot) el.append(dot);
      el.append(document.createTextNode(" " + value));
    }
    const pill = document.querySelector(".runtime-pill");
    if (pill) pill.textContent = value;
  }

  function renderCloudKeyStatus() {
    const key = savedProviderKey();
    if ($("cloudKeyStatus")) {
      $("cloudKeyStatus").textContent = key
        ? "Encrypted cloud key saved for " + key.provider + " (" + key.maskedHint + ")."
        : "No encrypted cloud key saved for " + provider() + ".";
    }
    if ($("keyStatus")) {
      $("keyStatus").textContent = key ? "Encrypted key saved for background agents" : "Add an API key in settings";
    }
  }

  function renderRailwayStatus() {
    const c = state.connection;
    const connected = Boolean(c && c.status === "connected");
    if ($("railwayStatus")) {
      $("railwayStatus").textContent = !connected ? "Not connected" :
        (c.project_id ? "Connected · " + (c.project_name || "Project") + " / " + (c.environment_name || "Environment") :
          "Connected · choose a project and environment");
    }
    if ($("railwayConnect")) $("railwayConnect").textContent = connected ? "Reconnect Railway" : "Connect Railway";
    if ($("railwayDisconnect")) $("railwayDisconnect").classList.toggle("hidden", !connected);
    if ($("railwayProjectPicker")) $("railwayProjectPicker").classList.toggle("hidden", !connected);
    setRuntimeStatus(hasCloudComputer() ? (savedProviderKey() ? "Cloud computer ready" : "Cloud computer connected · save a model key") : connected ? "Choose a Railway environment" : "Browser runtime");
  }

  function populateEnvironmentSelect() {
    const select = $("railwayEnvironmentSelect");
    if (!select) return;
    const projectId = $("railwayProjectSelect").value;
    const project = state.projects.find((p) => p.id === projectId);
    select.innerHTML = '<option value="">Choose an environment</option>';
    (project && project.environments || []).forEach((env) => {
      const option = document.createElement("option");
      option.value = env.id;
      option.textContent = env.name;
      select.append(option);
    });
    if (state.connection && state.connection.project_id === projectId && state.connection.environment_id) {
      select.value = state.connection.environment_id;
    }
  }

  async function loadRailwayProjects() {
    const result = await invoke("railway/projects", {}, "GET");
    state.projects = result.projects || [];
    const select = $("railwayProjectSelect");
    if (!select) return;
    select.innerHTML = '<option value="">Choose a project</option>';
    state.projects.forEach((project) => {
      const option = document.createElement("option");
      option.value = project.id;
      option.textContent = project.workspaceName + " / " + project.name;
      select.append(option);
    });
    if (state.connection && state.connection.project_id) select.value = state.connection.project_id;
    populateEnvironmentSelect();
  }

  async function refreshSettings() {
    if (!cloud() || !cloud().getUser()) {
      state.connection = null;
      state.projects = [];
      state.credentials = [];
      renderRailwayStatus();
      renderCloudKeyStatus();
      if ($("railwayProjectPicker")) $("railwayProjectPicker").classList.add("hidden");
      return;
    }
    try {
      const results = await Promise.all([
        invoke("railway/connection", {}, "GET"),
        invoke("credentials/list", {}, "GET"),
      ]);
      state.connection = results[0].connection || null;
      state.credentials = results[1].credentials || [];
      if (state.connection && state.connection.status === "connected") {
        try { await loadRailwayProjects(); } catch (e) {
          if ($("railwayStatus")) $("railwayStatus").textContent = "Connected, but project list could not load: " + (e.message || "retry");
        }
      }
      renderRailwayStatus();
      renderCloudKeyStatus();
      await resumeTask();
    } catch (e) {
      if ($("railwayStatus")) $("railwayStatus").textContent = e.message || "Cloud settings unavailable.";
      setRuntimeStatus("Cloud settings need attention");
    }
  }

  async function connectRailway() {
    try {
      const result = await invoke("railway/start", {});
      window.location.href = result.authorizationUrl;
    } catch (e) {
      notify(e.message || "Could not start Railway connection.");
    }
  }

  async function saveRailwaySelection() {
    try {
      const projectId = $("railwayProjectSelect").value;
      const environmentId = $("railwayEnvironmentSelect").value;
      const result = await invoke("railway/select", { projectId, environmentId });
      state.connection = Object.assign({}, state.connection || {}, {
        project_id: result.projectId,
        project_name: result.projectName,
        environment_id: result.environmentId,
        environment_name: result.environmentName,
        status: "connected",
      });
      renderRailwayStatus();
      notify("Cloud computer environment connected.");
    } catch (e) {
      notify(e.message || "Could not save Railway environment.");
    }
  }

  async function disconnectRailway() {
    if (!confirm("Disconnect Railway and destroy SkySource sandboxes for this account? Your saved project files remain in SkySource.")) return;
    try {
      await invoke("railway/disconnect", {});
      state.connection = null;
      state.projects = [];
      state.terminalId = null;
      renderRailwayStatus();
      notify("Railway disconnected. Your cloud project files are still saved.");
    } catch (e) {
      notify(e.message || "Could not disconnect Railway.");
    }
  }

  async function saveCredential(providerName, apiKey, endpoint) {
    const result = await invoke("credentials/save", { provider: providerName, apiKey, endpoint });
    await refreshSettings();
    notify("Provider key encrypted and saved for background agents.");
    return result;
  }

  async function removeCloudKey() {
    try {
      await invoke("credentials/delete", { provider: provider() });
      await refreshSettings();
      notify("Saved cloud key removed.");
    } catch (e) {
      notify(e.message || "Could not remove saved key.");
    }
  }

  function stopTaskPolling() {
    if (state.taskTimer) clearTimeout(state.taskTimer);
    state.taskTimer = null;
  }

  async function pollTask() {
    if (!state.taskId) return;
    try {
      const result = await invoke("agent/status", { taskId: state.taskId, after: state.taskCursor });
      state.taskCursor = Number(result.cursor || state.taskCursor);
      const task = result.task || {};
      (result.events || []).forEach((event) => {
        const payload = event.payload || {};
        if (event.event_type === "runtime_starting") setRuntimeStatus("Provisioning isolated Linux computer");
        else if (event.event_type === "waiting_capacity") setRuntimeStatus("Waiting for a free Railway computer");
        else if (event.event_type === "runtime_waking") setRuntimeStatus("Waking cloud computer");
        else if (event.event_type === "assistant_progress") setRuntimeStatus(String(payload.text || "Agent is working").slice(0, 100));
        else if (event.event_type === "tool_started") setRuntimeStatus("Running " + String(payload.name || "agent tool"));
        else if (event.event_type === "tool_finished") setRuntimeStatus("Finished " + String(payload.name || "agent tool"));
        else if (event.event_type === "browser_screenshot" && payload.dataUrl) {
          if ($("browserImage")) {
            $("browserImage").src = payload.dataUrl;
            $("browserImage").classList.remove("hidden");
          }
          if ($("browserStatus")) $("browserStatus").textContent = "Screenshot captured by the cloud agent.";
        } else if (event.event_type === "checkpoint_pending") setRuntimeStatus("Saving full computer snapshot");
        else if (event.event_type === "checkpoint_saved") setRuntimeStatus("Full computer snapshot saved");
        else if (event.event_type === "checkpoint_warning") setRuntimeStatus("Project synced · snapshot unavailable");
        else if (event.event_type === "continuing") setRuntimeStatus("Background agent continuing");
        else if (event.event_type === "retrying") setRuntimeStatus("Retrying: " + String(payload.message || ""));
      });
      if (task.status === "completed") {
        stopTaskPolling();
        setRuntimeStatus("Cloud agent finished");
        await cloud().refreshProject();
        state.taskId = null;
        notify("Cloud agent finished. Files synced; full computer snapshot queued.");
        return;
      }
      if (task.status === "failed") {
        stopTaskPolling();
        setRuntimeStatus("Cloud agent failed");
        notify(task.error || "Cloud agent failed. Check its task status.");
        state.taskId = null;
        return;
      }
      if (task.status === "cancelled") {
        stopTaskPolling();
        setRuntimeStatus("Cloud agent cancelled");
        state.taskId = null;
        return;
      }
      state.taskTimer = setTimeout(pollTask, 2500);
    } catch (e) {
      setRuntimeStatus("Reconnecting to cloud task");
      state.taskTimer = setTimeout(pollTask, 5000);
    }
  }

  async function resumeTask() {
    const p = current();
    if (!p || !p.agentId || !cloud() || !cloud().getUser()) return;
    try {
      const result = await invoke("agent/latest", { query: "?agentId=" + encodeURIComponent(p.agentId) }, "GET");
      if (result.task && result.task.id) {
        state.taskId = result.task.id;
        state.taskCursor = 0;
        stopTaskPolling();
        pollTask();
      }
    } catch {}
  }

  async function startTask(prompt) {
    if (!isCloudMode()) throw new Error("Connect a Railway computer and save an encrypted provider key in Settings first.");
    const p = current();
    if (!p) throw new Error("Select an agent first.");
    await cloud().syncNow();
    const project = current();
    const result = await invoke("agent/start", {
      workspaceId: project.id,
      agentId: project.agentId,
      conversationId: project.conversationId,
      prompt,
    });
    state.taskId = result.taskId;
    state.taskCursor = 0;
    stopTaskPolling();
    setRuntimeStatus("Cloud agent queued");
    pollTask();
    return result;
  }


  async function cancelCloudTask() {
    if (!state.taskId) {
      await resumeTask();
      if (!state.taskId) {
        notify("There is no active cloud agent task.");
        return;
      }
    }
    try {
      await invoke("agent/cancel", { taskId: state.taskId });
      stopTaskPolling();
      state.taskId = null;
      setRuntimeStatus("Cloud agent cancelled");
      notify("Cloud agent task cancelled.");
    } catch (e) {
      notify(e.message || "Could not cancel cloud agent task.");
    }
  }

  function appendTerminal(value) {
    if (!$("terminalOutput") || !value) return;
    $("terminalOutput").textContent += value;
    $("terminalOutput").scrollTop = $("terminalOutput").scrollHeight;
  }

  function terminalRecordText(record) {
    if (record.type === "exit") return "\n[process exited with code " + String(record.exitCode) + "]\n";
    const value = record.data ?? record.text ?? record.output ?? record.content ?? "";
    if (typeof value === "string") return value;
    return "";
  }

  function stopTerminalPolling() {
    if (state.terminalTimer) clearTimeout(state.terminalTimer);
    state.terminalTimer = null;
  }

  async function pollTerminal() {
    if (!state.terminalId) return;
    try {
      const result = await invoke("terminal/poll", { terminalId: state.terminalId });
      (result.records || []).forEach((record) => appendTerminal(terminalRecordText(record)));
      if (result.status === "exited") {
        stopTerminalPolling();
        if ($("terminalStatus")) $("terminalStatus").textContent = "Terminal process exited";
        return;
      }
      state.terminalTimer = setTimeout(pollTerminal, 1200);
    } catch (e) {
      stopTerminalPolling();
      state.terminalId = null;
      if ($("terminalStatus")) $("terminalStatus").textContent = "Terminal disconnected: " + (e.message || "reconnect") + ". Press Start terminal to reconnect.";
    }
  }

  async function startTerminal(retry) {
    if (state.terminalStarting) return;
    if (!hasCloudComputer()) {
      if ($("terminalStatus")) $("terminalStatus").textContent = "Connect a Railway computer in Settings.";
      return;
    }
    const p = current();
    if (!p) return;
    state.terminalStarting = true;
    try {
      await cloud().syncNow();
      const latest = await invoke("terminal/latest", { query: "?agentId=" + encodeURIComponent(p.agentId) }, "GET");
      if (latest.terminal) {
        state.terminalId = latest.terminal.id;
        try {
          const check = await invoke("terminal/poll", { terminalId: state.terminalId });
          (check.records || []).forEach((record) => appendTerminal(terminalRecordText(record)));
          if (check.status === "running") {
            if ($("terminalStatus")) $("terminalStatus").textContent = "Reconnected to persistent terminal";
            stopTerminalPolling();
            pollTerminal();
            return;
          }
        } catch {}
        state.terminalId = null;
      }
      const runtime = await invoke("runtime/ensure", { workspaceId: p.id, agentId: p.agentId });
      if (runtime.status === "capacity") {
        const message = runtime.message || "The selected Railway environment is at its SkySource computer limit.";
        if ($("terminalStatus")) $("terminalStatus").textContent = message;
        notify(message);
        return;
      }
      if (runtime.status !== "running") {
        if ($("terminalStatus")) $("terminalStatus").textContent = "Starting isolated Linux computer…";
        if (Number(retry || 0) < 40) setTimeout(() => startTerminal(Number(retry || 0) + 1), 3000);
        else if ($("terminalStatus")) $("terminalStatus").textContent = "Computer is still starting. Tap Start terminal to retry.";
        return;
      }
      const started = await invoke("terminal/start", { workspaceId: p.id, agentId: p.agentId, command: "bash", cwd: "/workspace" });
      state.terminalId = started.terminalId;
      if ($("terminalOutput")) $("terminalOutput").textContent = "Connected to isolated Linux computer at /workspace.\n";
      if ($("terminalStatus")) $("terminalStatus").textContent = "Connected · " + p.name;
      stopTerminalPolling();
      pollTerminal();
    } catch (e) {
      if ($("terminalStatus")) $("terminalStatus").textContent = e.message || "Could not start terminal.";
      notify(e.message || "Could not start terminal.");
    } finally {
      state.terminalStarting = false;
    }
  }

  async function sendTerminalInput(event) {
    event.preventDefault();
    const input = $("terminalInput").value;
    if (!state.terminalId || !input) return;
    $("terminalInput").value = "";
    try {
      await invoke("terminal/input", { terminalId: state.terminalId, input: input + "\n" });
      pollTerminal();
    } catch (e) {
      notify(e.message || "Terminal input failed.");
    }
  }

  async function stopTerminal() {
    if (!state.terminalId) return;
    try {
      await invoke("terminal/kill", { terminalId: state.terminalId });
      appendTerminal("\n[terminal stopped]\n");
    } catch (e) {
      notify(e.message || "Could not stop terminal.");
    }
    state.terminalId = null;
    stopTerminalPolling();
    if ($("terminalStatus")) $("terminalStatus").textContent = "Terminal stopped";
  }

  async function browserAction(action, extras) {
    if (!hasCloudComputer()) {
      if ($("browserStatus")) $("browserStatus").textContent = "Connect a Railway computer in Settings first.";
      return;
    }
    const p = current();
    if (!p) return;
    try {
      const result = await invoke("browser/action", Object.assign({ workspaceId: p.id, agentId: p.agentId, action }, extras || {}));
      if (result.status !== "ready") {
        if ($("browserStatus")) $("browserStatus").textContent = result.message || "Cloud browser is starting.";
        if (result.status === "provisioning" || result.status === "sleeping" || result.installing) {
          if (state.browserTimer) clearTimeout(state.browserTimer);
          state.browserTimer = setTimeout(() => browserAction(action, extras), result.installing ? 10000 : 3500);
        }
        return;
      }
      if (result.installing) {
        if ($("browserStatus")) $("browserStatus").textContent = result.message || "Installing browser tools…";
        if (state.browserTimer) clearTimeout(state.browserTimer);
        state.browserTimer = setTimeout(() => browserAction(action, extras), 10000);
        return;
      }
      if (result.dataUrl && $("browserImage")) {
        $("browserImage").src = result.dataUrl;
        $("browserImage").classList.remove("hidden");
      }
      if ($("browserTextOutput")) $("browserTextOutput").textContent = result.text || "";
      if ($("browserStatus")) $("browserStatus").textContent = (result.title ? result.title + " · " : "") + (result.url || "Browser ready") + (result.checkpointPending ? " · snapshot queued" : "");
    } catch (e) {
      if ($("browserStatus")) $("browserStatus").textContent = e.message || "Browser action failed.";
    }
  }

  function refreshTerminal() {
    if (!hasCloudComputer()) {
      if ($("terminalStatus")) $("terminalStatus").textContent = "Connect a Railway computer in Settings.";
      return;
    }
    if ($("terminalStatus")) $("terminalStatus").textContent = "Ready · press Start terminal to connect.";
  }

  function refreshBrowser() {
    if (!hasCloudComputer()) {
      if ($("browserStatus")) $("browserStatus").textContent = "Connect a Railway computer in Settings.";
      return;
    }
    if ($("browserStatus")) $("browserStatus").textContent = "Cloud browser ready. Open a URL to begin.";
  }

  if ($("railwayConnect")) $("railwayConnect").addEventListener("click", connectRailway);
  if ($("railwayProjectSelect")) $("railwayProjectSelect").addEventListener("change", populateEnvironmentSelect);
  if ($("railwaySaveSelection")) $("railwaySaveSelection").addEventListener("click", saveRailwaySelection);
  if ($("railwayDisconnect")) $("railwayDisconnect").addEventListener("click", disconnectRailway);
  if ($("removeCloudKey")) $("removeCloudKey").addEventListener("click", removeCloudKey);
  if ($("terminalStart")) $("terminalStart").addEventListener("click", () => startTerminal(0));
  if ($("terminalStop")) $("terminalStop").addEventListener("click", stopTerminal);
  if ($("cancelCloudTask")) $("cancelCloudTask").addEventListener("click", cancelCloudTask);
  if ($("terminalForm")) $("terminalForm").addEventListener("submit", sendTerminalInput);
  if ($("browserGo")) $("browserGo").addEventListener("click", () => browserAction("open", { url: $("browserUrl").value.trim() }));
  if ($("browserScreenshot")) $("browserScreenshot").addEventListener("click", () => browserAction("screenshot", {}));
  if ($("browserApply")) $("browserApply").addEventListener("click", () => browserAction($("browserActionSelect").value, {
    selector: $("browserSelector").value.trim(),
    text: $("browserText").value,
    key: $("browserText").value || "Enter",
  }));
  if ($("browserUrl")) $("browserUrl").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); browserAction("open", { url: $("browserUrl").value.trim() }); } });

  window.addEventListener("skysource:auth", () => refreshSettings());
  window.addEventListener("skysource:project", () => { stopTaskPolling(); state.taskId = null; resumeTask(); refreshTerminal(); });
  if ($("provider")) $("provider").addEventListener("change", renderCloudKeyStatus);
  window.addEventListener("skysource:changed", () => {
    if (cloud() && cloud().getUser()) {
      clearTimeout(state.resumeTimer);
      state.resumeTimer = setTimeout(resumeTask, 900);
    }
  });
  window.addEventListener("focus", () => { if (cloud() && cloud().getUser()) refreshSettings(); });

  const params = new URLSearchParams(location.search);
  if (params.get("railway") === "connected") {
    notify("Railway connected. Choose a project and environment in Settings.");
    history.replaceState({}, "", location.pathname);
  } else if (params.get("railway") === "error") {
    notify("Railway connection failed: " + (params.get("reason") || "try again"));
    history.replaceState({}, "", location.pathname);
  }

  window.SkySourceRuntime = {
    isCloudMode,
    hasCloudComputer,
    startTask,
    saveCredential,
    refreshSettings,
    refreshTerminal,
    refreshBrowser,
  };
  setTimeout(refreshSettings, 0);
})();
