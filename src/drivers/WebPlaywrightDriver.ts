import crypto from 'node:crypto';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type LaunchOptions,
  type Page,
} from 'playwright';
import { BlindfoldError } from '../types.js';
import {
  decodePngToRgba,
  resolveViewportSpec,
  type BlindfoldDriver,
  type CapturedFrame,
  type ClickOptions,
  type DriverAttachOptions,
  type DriverLaunchOptions,
  type KeyModifier,
  type ResolvedViewport,
  type ViewportSpec,
} from './DriverContract.js';
import { detectWindowsChromiumBrowser } from './windowsRuntime.js';

export interface PostSessionElementGeometry {
  readonly tag: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fontSizePx: number;
  readonly lineHeightPx: number;
  readonly paddingTopPx: number;
  readonly paddingRightPx: number;
  readonly paddingBottomPx: number;
  readonly paddingLeftPx: number;
  readonly marginTopPx: number;
  readonly marginRightPx: number;
  readonly marginBottomPx: number;
  readonly marginLeftPx: number;
  readonly overflowX: string;
  readonly overflowY: string;
  readonly isClipped: boolean;
  readonly zIndex: string;
}

export interface PostSessionGeometrySnapshot {
  readonly viewport: ResolvedViewport;
  readonly elementCount: number;
  readonly elements: readonly PostSessionElementGeometry[];
  readonly collectedAtIso: string;
}

export interface WebPlaywrightDriverConfig {
  readonly postSessionUnlockToken?: string;
}

const KEY_ALIAS_MAP: Readonly<Record<string, string>> = {
  esc: 'Escape',
  return: 'Enter',
  ctrl: 'Control',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  space: ' ',
};

function normalizePlaywrightKey(key: string): string {
  const lower = key.trim().toLowerCase();
  return KEY_ALIAS_MAP[lower] ?? key;
}

export class WebPlaywrightDriver implements BlindfoldDriver {
  public readonly kind = 'web-playwright' as const;

  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private viewport: ResolvedViewport = resolveViewportSpec('desktop1080p');
  private ownsBrowser = false;

  private blindLocked = true;
  private readonly postSessionUnlockToken: string | null;

  constructor(config: WebPlaywrightDriverConfig = {}) {
    this.postSessionUnlockToken = config.postSessionUnlockToken ?? null;
  }

  public unlockPostSession(unlockToken: string): void {
    if (!this.verifyUnlockToken(unlockToken)) {
      throw new BlindfoldError(
        'ERR_REPO_JAIL_VIOLATION',
        'Invalid unlockToken: cannot unlock post-session geometry collection.',
      );
    }
    this.blindLocked = false;
  }

  public isBlindLocked(): boolean {
    return this.blindLocked;
  }

  private verifyUnlockToken(candidate: string): boolean {
    if (!this.postSessionUnlockToken || candidate.length === 0) {
      return false;
    }
    const expectedBuf = Buffer.from(this.postSessionUnlockToken, 'utf8');
    const actualBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  private requirePage(): Page {
    if (!this.page || this.page.isClosed()) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'WebPlaywrightDriver is not connected to an active page.',
      );
    }
    return this.page;
  }

  public async launch(options: DriverLaunchOptions): Promise<void> {
    await this.close();

    this.viewport = resolveViewportSpec(options.viewport ?? 'desktop1080p');
    const detected = detectWindowsChromiumBrowser(
      options.executablePath,
      options.channel,
    );

    const launchOpts: LaunchOptions = {
      headless: options.headless ?? true,
      args: [
        '--disable-gpu-sandbox',
        '--disable-background-timer-throttling',
        ...(options.args ?? []),
      ],
    };

    if (detected.kind === 'explicit' || detected.kind === 'playwright-chromium') {
      if (detected.executablePath) {
        launchOpts.executablePath = detected.executablePath;
      }
    } else if (detected.channel) {
      launchOpts.channel = detected.channel;
    } else if (detected.executablePath) {
      launchOpts.executablePath = detected.executablePath;
    }

    this.browser = await chromium.launch(launchOpts);
    this.ownsBrowser = true;
    await this.createContextAndPage(this.viewport, options.url, options.startupTimeoutMs);
  }

  public async attach(options: DriverAttachOptions): Promise<void> {
    await this.close();

    const cdpEndpoint =
      options.cdpUrl ??
      (options.cdpPort !== undefined
        ? `http://127.0.0.1:${options.cdpPort}`
        : undefined);

    if (!cdpEndpoint) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'WebPlaywrightDriver.attach requires cdpUrl or cdpPort.',
      );
    }

    this.viewport = resolveViewportSpec(options.viewport ?? 'desktop1080p');
    this.browser = await chromium.connectOverCDP(cdpEndpoint, {
      timeout: options.timeoutMs ?? 15000,
    });
    this.ownsBrowser = false;

    const existingContexts = this.browser.contexts();
    const firstContext = existingContexts[0];
    if (firstContext) {
      this.context = firstContext;
      const existingPage = firstContext.pages()[0];
      this.page = existingPage ?? (await firstContext.newPage());
      await this.page.setViewportSize({
        width: this.viewport.width,
        height: this.viewport.height,
      });
      if (options.url) {
        await this.page.goto(options.url, {
          waitUntil: 'domcontentloaded',
          timeout: options.timeoutMs ?? 15000,
        });
      }
    } else {
      await this.createContextAndPage(this.viewport, options.url, options.timeoutMs);
    }
  }

  private async createContextAndPage(
    vp: ResolvedViewport,
    url?: string,
    timeoutMs = 15000,
  ): Promise<void> {
    if (!this.browser) {
      throw new BlindfoldError('ERR_DRIVER_ERROR', 'Browser not initialized.');
    }

    this.context = await this.browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.scaleFactor,
    });
    this.page = await this.context.newPage();

    if (url && url.trim().length > 0) {
      await this.page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: timeoutMs,
      });
    }
  }

  public async captureRgbaFrame(): Promise<CapturedFrame> {
    const page = this.requirePage();
    // Capture at CSS pixel scale so the returned PNG dimensions match the
    // logical viewport coordinates used by dispatchClick/CoordinateRuler 1:1,
    // while Chromium renders layout/fonts/DPR at the active deviceScaleFactor.
    const pngBuffer = await page.screenshot({
      type: 'png',
      scale: 'css',
      animations: 'allow',
    });

    return decodePngToRgba(pngBuffer, {
      scaleFactor: this.viewport.scaleFactor,
      dpiScalePercent: this.viewport.dpiScalePercent,
    });
  }

  public async dispatchClick(
    x: number,
    y: number,
    opts: ClickOptions = {},
  ): Promise<void> {
    const page = this.requirePage();
    await page.mouse.click(x, y, {
      button: opts.button ?? 'left',
      clickCount: opts.clickCount ?? 1,
      delay: opts.delayMs ?? 10,
    });
  }

  public async dispatchDoubleClick(x: number, y: number): Promise<void> {
    const page = this.requirePage();
    await page.mouse.dblclick(x, y, { delay: 10 });
  }

  public async dispatchDrag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps = 10,
  ): Promise<void> {
    const page = this.requirePage();
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: Math.max(2, steps) });
    await page.mouse.up();
  }

  public async dispatchType(text: string): Promise<void> {
    const page = this.requirePage();
    await page.keyboard.type(text, { delay: 5 });
  }

  public async dispatchKey(
    key: string,
    modifiers: readonly KeyModifier[] = [],
  ): Promise<void> {
    const page = this.requirePage();
    const normalized = normalizePlaywrightKey(key);
    const combo =
      modifiers.length > 0
        ? `${modifiers.join('+')}+${normalized}`
        : normalized;
    await page.keyboard.press(combo);
  }

  public async dispatchScroll(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    const page = this.requirePage();
    await page.mouse.move(x, y);
    await page.mouse.wheel(deltaX, deltaY);
  }

  public async resizeViewport(spec: ViewportSpec): Promise<ResolvedViewport> {
    const page = this.requirePage();
    const next = resolveViewportSpec(spec);

    if (
      Math.abs(next.scaleFactor - this.viewport.scaleFactor) > 0.001 &&
      this.browser &&
      this.ownsBrowser
    ) {
      const currentUrl = page.url();
      await this.context?.close();
      this.context = null;
      this.page = null;
      await this.createContextAndPage(
        next,
        currentUrl && currentUrl !== 'about:blank' ? currentUrl : undefined,
      );
    } else {
      await page.setViewportSize({ width: next.width, height: next.height });
    }

    this.viewport = next;
    return { ...this.viewport };
  }

  public async getViewport(): Promise<ResolvedViewport> {
    return { ...this.viewport };
  }

  /**
   * Strictly gated geometry extractor for Stage 4 SpacingPhysicsEngine.
   * Throws ERR_REPO_JAIL_VIOLATION if called while blind-locked or with an invalid unlockToken.
   */
  public async collectPostSessionGeometry(
    unlockToken: string,
  ): Promise<PostSessionGeometrySnapshot> {
    if (this.blindLocked || !this.verifyUnlockToken(unlockToken)) {
      throw new BlindfoldError(
        'ERR_REPO_JAIL_VIOLATION',
        'Post-session geometry collection is forbidden while blind-locked.',
      );
    }

    const page = this.requirePage();
    const elements = await page.evaluate((): PostSessionElementGeometry[] => {
      const nodes = Array.from(
        document.querySelectorAll('button,a,input,textarea,select,label,h1,h2,h3,p,div,span'),
      );
      const out: PostSessionElementGeometry[] = [];
      for (const el of nodes.slice(0, 500)) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) {
          continue;
        }
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          continue;
        }
        const isClipped =
          (el.scrollWidth > el.clientWidth + 1 &&
            (cs.overflowX === 'hidden' || cs.overflowX === 'clip')) ||
          (el.scrollHeight > el.clientHeight + 1 &&
            (cs.overflowY === 'hidden' || cs.overflowY === 'clip'));

        out.push({
          tag: el.tagName.toLowerCase(),
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          fontSizePx: Number.parseFloat(cs.fontSize) || 0,
          lineHeightPx: Number.parseFloat(cs.lineHeight) || 0,
          paddingTopPx: Number.parseFloat(cs.paddingTop) || 0,
          paddingRightPx: Number.parseFloat(cs.paddingRight) || 0,
          paddingBottomPx: Number.parseFloat(cs.paddingBottom) || 0,
          paddingLeftPx: Number.parseFloat(cs.paddingLeft) || 0,
          marginTopPx: Number.parseFloat(cs.marginTop) || 0,
          marginRightPx: Number.parseFloat(cs.marginRight) || 0,
          marginBottomPx: Number.parseFloat(cs.marginBottom) || 0,
          marginLeftPx: Number.parseFloat(cs.marginLeft) || 0,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          isClipped,
          zIndex: cs.zIndex,
        });
      }
      return out;
    });

    return {
      viewport: { ...this.viewport },
      elementCount: elements.length,
      elements,
      collectedAtIso: new Date().toISOString(),
    };
  }

  public async close(): Promise<void> {
    try {
      if (this.ownsBrowser) {
        await this.context?.close();
        await this.browser?.close();
      } else {
        await this.browser?.close();
      }
    } finally {
      this.page = null;
      this.context = null;
      this.browser = null;
      this.ownsBrowser = false;
    }
  }
}
