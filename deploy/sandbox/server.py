"""Isolated per-agent browser service. It has no Docker socket or host filesystem mount."""
import asyncio
import base64
import ipaddress
import os
from pathlib import Path
import socket
from urllib.parse import urlparse

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from playwright.async_api import TimeoutError as PlaywrightTimeoutError, async_playwright

TOKEN = os.environ["SKYSOURCE_SANDBOX_TOKEN"]
app = FastAPI(title="SkySource isolated browser")
_playwright = None
_context = None
_page = None
_lock = asyncio.Lock()

@app.middleware("http")
async def authenticate(request, call_next):
    supplied = request.headers.get("authorization", "")
    expected = "Bearer " + TOKEN
    if supplied != expected:
        return JSONResponse({"detail": "Authentication required."}, status_code=401)
    return await call_next(request)

async def public_url(value: str) -> bool:
    try:
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return False
        host = parsed.hostname.lower().rstrip(".")
        if host in {"localhost", "metadata.google.internal"} or host.endswith((".local", ".internal", ".localhost")):
            return False
        try:
            addresses = {ipaddress.ip_address(host)}
        except ValueError:
            infos = await asyncio.get_running_loop().getaddrinfo(
                host, parsed.port or (443 if parsed.scheme == "https" else 80),
                type=socket.SOCK_STREAM,
            )
            addresses = {ipaddress.ip_address(item[4][0]) for item in infos}
        return bool(addresses) and all(address.is_global for address in addresses)
    except (ValueError, OSError):
        return False

async def page():
    global _playwright, _context, _page
    async with _lock:
        if _page and not _page.is_closed():
            return _page
        if _playwright is None:
            _playwright = await async_playwright().start()
        profile = "/workspace/.skysource/browser-profile"
        os.makedirs(profile, mode=0o700, exist_ok=True)
        _context = await _playwright.chromium.launch_persistent_context(
            user_data_dir=profile,
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
            viewport={"width": 1440, "height": 900},
            accept_downloads=True,
        )
        async def guard(route):
            if await public_url(route.request.url):
                await route.continue_()
            else:
                await route.abort("blockedbyclient")
        await _context.route("**/*", guard)
        async def guard_websocket(route):
            target = route.url.replace("ws://", "http://", 1).replace("wss://", "https://", 1)
            if await public_url(target):
                await route.connect_to_server()
            else:
                await route.close(code=1008, reason="Private network access is blocked.")
        await _context.route_web_socket("**/*", guard_websocket)
        _page = _context.pages[0] if _context.pages else await _context.new_page()
        return _page

@app.get("/health")
async def health():
    return {"ok": True, "runtime": "isolated-browser"}

@app.post("/navigate")
async def navigate(body: dict):
    url = str(body.get("url", ""))
    if not await public_url(url):
        raise HTTPException(400, "Only public HTTP and HTTPS websites can be opened.")
    p = await page()
    response = await p.goto(url, wait_until="domcontentloaded", timeout=45000)
    return {"url": p.url, "title": await p.title(), "status": response.status if response else None}

@app.get("/snapshot")
async def snapshot():
    p = await page()
    controls = await p.locator("a,button,input,textarea,select,[role=button]").evaluate_all(
        """els => els.slice(0,100).map((e,i)=>({
          index:i, tag:e.tagName.toLowerCase(), role:e.getAttribute('role'),
          text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('placeholder')||'').trim().slice(0,160),
          type:e.getAttribute('type'), name:e.getAttribute('name'),
          placeholder:e.getAttribute('placeholder'), href:e.getAttribute('href')
        }))"""
    )
    return {"url": p.url, "title": await p.title(),
            "text": (await p.locator("body").inner_text(timeout=15000))[:14000],
            "controls": controls}

@app.post("/click")
async def click(body: dict):
    p = await page()
    selector = str(body.get("selector", ""))
    if not selector or len(selector) > 1000:
        raise HTTPException(400, "A valid selector is required.")
    try:
        async with p.expect_download(timeout=2500) as pending:
            await p.locator(selector).first.click(timeout=15000)
        download = await pending.value
        temporary = await download.path()
        size = Path(temporary).stat().st_size if temporary else 0
        if size > 25 * 1024 * 1024:
            await download.delete()
            return {"downloaded": False, "error": "Browser downloads are limited to 25 MB."}
        filename = Path(download.suggested_filename.replace("\\", "/")).name
        if not filename or filename in {".", ".."}:
            filename = "download.bin"
        target = Path("/workspace") / filename
        used = sum(item.stat().st_size for item in Path("/workspace").rglob("*") if item.is_file() and not item.is_symlink())
        previous = target.stat().st_size if target.is_file() else 0
        if used - previous + size > 100 * 1024 * 1024:
            await download.delete()
            return {"downloaded": False, "error": "This agent workspace has reached its 100 MB file quota."}
        await download.save_as(str(target))
        return {"url": p.url, "title": await p.title(), "downloaded": True, "path": filename}
    except PlaywrightTimeoutError:
        await p.wait_for_timeout(400)
        return {"url": p.url, "title": await p.title(), "downloaded": False}

@app.post("/type")
async def type_text(body: dict):
    p = await page()
    selector, value = str(body.get("selector", "")), str(body.get("text", ""))
    if not selector or len(selector) > 1000 or len(value) > 20000:
        raise HTTPException(400, "Invalid selector or input is too long.")
    await p.locator(selector).first.fill(value, timeout=15000)
    return {"filled": selector, "characters": len(value)}

@app.post("/press")
async def press(body: dict):
    p = await page()
    selector, key = str(body.get("selector", "")), str(body.get("key", ""))
    if not selector or len(selector) > 1000 or not key or len(key) > 40:
        raise HTTPException(400, "Invalid selector or key.")
    await p.locator(selector).first.press(key, timeout=15000)
    await p.wait_for_timeout(400)
    return {"url": p.url, "title": await p.title()}

@app.get("/screenshot")
async def screenshot():
    p = await page()
    raw = await p.screenshot(full_page=False)
    return {"png": base64.b64encode(raw).decode("ascii")}

@app.on_event("shutdown")
async def shutdown():
    global _playwright, _context
    if _context:
        await _context.close()
    if _playwright:
        await _playwright.stop()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8765, log_level="warning")
