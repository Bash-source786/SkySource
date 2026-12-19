import asyncio

from playwright.async_api import async_playwright


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        page = await browser.new_page()
        await page.set_content("<title>SkySource ARM64 smoke test</title>")
        assert await page.title() == "SkySource ARM64 smoke test"
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
