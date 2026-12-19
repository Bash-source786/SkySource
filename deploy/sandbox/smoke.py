import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = await browser.new_page()
        await page.set_content("<title>SkySource sandbox smoke</title><h1>ready</h1>")
        assert await page.title() == "SkySource sandbox smoke"
        assert await page.locator("h1").inner_text() == "ready"
        await browser.close()

asyncio.run(main())
