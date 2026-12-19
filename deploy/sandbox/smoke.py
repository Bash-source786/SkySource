import asyncio
import os

os.environ.setdefault("SKYSOURCE_SANDBOX_TOKEN", "ci-sandbox-token-that-is-long-enough")

from server import page, public_url, shutdown


async def main():
    browser_page = await page()
    await browser_page.set_content("<title>SkySource sandbox smoke</title><h1>ready</h1>")
    assert await browser_page.title() == "SkySource sandbox smoke"
    assert await browser_page.locator("h1").inner_text() == "ready"

    # The browser's request guard must reject loopback, private and metadata
    # targets before Chromium is allowed to navigate to them.
    for url in (
        "http://127.0.0.1:8000/",
        "http://localhost/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/",
        "http://192.168.1.1/",
    ):
        assert await public_url(url) is False, f"Private destination was allowed: {url}"

    await shutdown()


asyncio.run(main())
