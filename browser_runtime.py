"""Persistent Playwright browser sessions, one isolated profile per SkySource workspace."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

_sessions = {}
_lock = asyncio.Lock()

async def page_for(project_id: str, data_dir: Path):
    async with _lock:
        session = _sessions.get(project_id)
        if session:
            return session["page"]
        runtime = await async_playwright().start()
        profile = data_dir / "browser-profiles" / project_id
        profile.mkdir(parents=True, exist_ok=True)
        context = await runtime.chromium.launch_persistent_context(
            user_data_dir=str(profile),
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
            viewport={"width": 1440, "height": 900},
        )
        page = context.pages[0] if context.pages else await context.new_page()
        _sessions[project_id] = {"runtime": runtime, "context": context, "page": page}
        return page

async def navigate(project_id: str, data_dir: Path, url: str):
    if not url.startswith(("https://", "http://")):
        raise ValueError("Browser navigation only supports http:// and https:// URLs.")
    page = await page_for(project_id, data_dir)
    response = await page.goto(url, wait_until="domcontentloaded", timeout=45000)
    return {"url": page.url, "title": await page.title(), "status": response.status if response else None}

async def snapshot(project_id: str, data_dir: Path):
    page = await page_for(project_id, data_dir)
    title = await page.title()
    url = page.url
    text = await page.locator("body").inner_text(timeout=15000)
    controls = await page.locator("a,button,input,textarea,select,[role=button]").evaluate_all(
        """els => els.slice(0,100).map((e,i)=>({
          index:i, tag:e.tagName.toLowerCase(), role:e.getAttribute('role'),
          text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('placeholder')||'').trim().slice(0,160),
          type:e.getAttribute('type'), name:e.getAttribute('name'),
          placeholder:e.getAttribute('placeholder'), href:e.getAttribute('href')
        }))"""
    )
    return {"url": url, "title": title, "text": text[:14000], "controls": controls}

async def click(project_id: str, data_dir: Path, selector: str):
    page = await page_for(project_id, data_dir)
    await page.locator(selector).first.click(timeout=15000)
    await page.wait_for_timeout(500)
    return {"url": page.url, "title": await page.title()}

async def type_text(project_id: str, data_dir: Path, selector: str, text: str):
    page = await page_for(project_id, data_dir)
    await page.locator(selector).first.fill(text, timeout=15000)
    return {"filled": selector, "characters": len(text)}

async def press(project_id: str, data_dir: Path, selector: str, key: str):
    page = await page_for(project_id, data_dir)
    await page.locator(selector).first.press(key, timeout=15000)
    await page.wait_for_timeout(400)
    return {"url": page.url, "title": await page.title()}

async def screenshot(project_id: str, data_dir: Path):
    page = await page_for(project_id, data_dir)
    # Keep screenshots inside the same agent-scoped workspace as its files.
    if "--" in project_id:
        workspace_id, agent_id = project_id.split("--", 1)
        if agent_id == "default-" + workspace_id:
            workspace = data_dir / "workspaces" / workspace_id
        else:
            workspace = data_dir / "agent-workspaces" / workspace_id / agent_id
    else:
        workspace = data_dir / "workspaces" / project_id
    folder = workspace / ".skysource" / "screenshots"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "latest.png"
    await page.screenshot(path=str(path), full_page=False)
    return str(path)

async def close_all():
    for session in list(_sessions.values()):
        try:
            await session["context"].close()
            await session["runtime"].stop()
        except Exception:
            pass
    _sessions.clear()
