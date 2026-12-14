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
  resolveFlickVector,
  resolveViewportSpec,
  type BlindfoldDriver,
  type CapturedFrame,
  type ClickOptions,
  type DriverAttachOptions,
  type DriverLaunchOptions,
  type FlickDirection,
  type KeyModifier,
  type ResolvedViewport,
  type ViewportSpec,
} from './DriverContract.js';
import { detectWindowsChromiumBrowser } from './windowsRuntime.js';

export interface GeometryBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ChromePanelRole = 'top' | 'left' | 'right' | 'bottom' | 'drawer';

export interface PostSessionChromePanel {
  readonly role: ChromePanelRole;
  readonly box: GeometryBox;
  readonly tag?: string;
  readonly id?: string;
}

export interface PostSessionPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PostSessionContainer {
  readonly box: GeometryBox;
  readonly padding: PostSessionPadding;
  readonly childBoxes: readonly GeometryBox[];
  readonly groupId?: string;
  readonly innerContentBox?: GeometryBox;
  readonly hasVisualBoundary: boolean;
  readonly parentContainerIndex?: number;
  readonly gapPx?: number;
  readonly inFloatingLayerIndex?: number;
  readonly borderRadiusPx?: number;
  readonly boxShadowBlurPx?: number;
  readonly borderTopWidthPx?: number;
  readonly borderTopColor?: string;
  readonly backgroundColor?: string;
  readonly isDockedBay?: boolean;
  readonly bayRole?: string;
}

export interface PostSessionClickable {
  readonly box: GeometryBox;
  readonly label: string;
  readonly isDestructive: boolean;
  readonly isDenseToolbar: boolean;
  readonly inFloatingLayerIndex?: number;
}

export interface PostSessionTextNode {
  readonly text: string;
  readonly box: GeometryBox;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly hasEllipsisOverflow: boolean;
}

export type FloatingLayerKind =
  | 'modal'
  | 'dialog'
  | 'popover'
  | 'menu'
  | 'dropdown'
  | 'tooltip';

export interface PostSessionFloatingLayer {
  readonly kind: FloatingLayerKind;
  readonly box: GeometryBox;
  readonly scrollableY: boolean;
  readonly contentHeight: number;
  readonly closeButtonBox?: GeometryBox;
  readonly obscuringLayerBoxes?: readonly GeometryBox[];
}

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
  readonly borderRadiusPx?: number;
  readonly boxShadowBlurPx?: number;
  readonly fontVariantNumeric?: string;
  readonly fontFamily?: string;
  readonly backgroundColor?: string;
  readonly borderTopWidthPx?: number;
  readonly borderTopColor?: string;
  readonly borderRightWidthPx?: number;
  readonly borderBottomWidthPx?: number;
  readonly borderLeftWidthPx?: number;
  readonly dataRole?: string;
  readonly id?: string;
  readonly className?: string;
}

export interface PostSessionWorkstationMeta {
  readonly hasTabularNums: boolean;
  readonly numericElementCount: number;
  readonly tabularNumericElementCount: number;
  readonly hasCustomDarkScrollbar: boolean;
  readonly detectedWideLightScrollbar: boolean;
  readonly hasTopMasterBridge: boolean;
  readonly hasBottomMasterBridge: boolean;
  readonly topBridgeHeightPx: number;
  readonly bottomBridgeHeightPx: number;
  readonly hasCustomContextMenuHint: boolean;
}

export interface PostSessionContextMenuLayer {
  readonly box: GeometryBox;
  readonly edgeMarginPx: number;
  readonly quickActionCount: number;
  readonly sliderCount: number;
  readonly smartActionCount: number;
  readonly hasCoachmarkTrigger: boolean;
  readonly itemLabels: readonly string[];
}

export interface PostSessionCoachmarkSpotlight {
  readonly box: GeometryBox;
  readonly hasCutout: boolean;
  readonly hasTargetAnchor: boolean;
  readonly targetAnchorBox?: GeometryBox;
  readonly stepProgressText?: string;
}

export interface PostSessionTrafficLightBadge {
  readonly box: GeometryBox;
  readonly status: 'ok' | 'warn' | 'critical' | 'unknown';
  readonly label: string;
}

export interface PostSessionAiProseBlock {
  readonly text: string;
  readonly charCount: number;
  readonly lineCount: number;
  readonly insideFloatingLayer: boolean;
  readonly hasVisualHierarchySibling: boolean;
}

export interface PostSessionTactileSignals {
  readonly contextMenuLayers: readonly PostSessionContextMenuLayer[];
  readonly slidersInMenus: number;
  readonly checkboxCount: number;
  readonly decisionActionButtons: readonly string[];
  readonly progressScoreBarCount: number;
  readonly coachmarkSpotlights: readonly PostSessionCoachmarkSpotlight[];
  readonly trafficLightBadges: readonly PostSessionTrafficLightBadge[];
  readonly errorTextBlocks: readonly string[];
  readonly aiProseBlocks: readonly PostSessionAiProseBlock[];
  readonly shortcutHintTexts: readonly string[];
}

export interface PostSessionGeometrySnapshot {
  readonly viewport: ResolvedViewport;
  readonly elementCount: number;
  readonly elements: readonly PostSessionElementGeometry[];
  readonly chromePanels: readonly PostSessionChromePanel[];
  readonly containers: readonly PostSessionContainer[];
  readonly clickables: readonly PostSessionClickable[];
  readonly textNodes: readonly PostSessionTextNode[];
  readonly floatingLayers: readonly PostSessionFloatingLayer[];
  readonly workstationMeta?: PostSessionWorkstationMeta;
  readonly tactileSignals?: PostSessionTactileSignals;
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

  public async dispatchRightClick(
    x: number,
    y: number,
    delayMs = 12,
  ): Promise<void> {
    const page = this.requirePage();
    await page.mouse.click(x, y, {
      button: 'right',
      delay: Math.max(0, delayMs),
    });
  }

  public async dispatchFlickRight(
    x: number,
    y: number,
    direction: FlickDirection,
    distancePx = 24,
    durationMs = 120,
  ): Promise<void> {
    const page = this.requirePage();
    const { dx, dy, clampedDurationMs } = resolveFlickVector(
      direction,
      distancePx,
      durationMs,
    );
    const steps = 2;
    const stepDelayMs = Math.max(2, Math.floor(Math.min(clampedDurationMs, 40) / steps));

    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    try {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        await page.mouse.move(x + dx * t, y + dy * t);
        if (i < steps) {
          await new Promise((r) => setTimeout(r, stepDelayMs));
        }
      }
    } finally {
      await page.mouse.up({ button: 'right' });
    }
  }

  public async dispatchHoldAb(
    x: number,
    y: number,
    durationMs = 250,
  ): Promise<CapturedFrame> {
    const page = this.requirePage();
    const holdMs = Math.max(10, Math.round(durationMs));
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'left' });
    try {
      await new Promise((r) => setTimeout(r, holdMs));
      return await this.captureRgbaFrame();
    } finally {
      await page.mouse.up({ button: 'left' });
    }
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
    const extracted = await page.evaluate((): {
      readonly elements: PostSessionElementGeometry[];
      readonly chromePanels: PostSessionChromePanel[];
      readonly containers: PostSessionContainer[];
      readonly clickables: PostSessionClickable[];
      readonly textNodes: PostSessionTextNode[];
      readonly floatingLayers: PostSessionFloatingLayer[];
      readonly workstationMeta: PostSessionWorkstationMeta;
      readonly tactileSignals: PostSessionTactileSignals;
    } => {
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;

      const toBox = (r: DOMRect): GeometryBox => ({
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100,
      });

      const parseBorderRadiusPx = (
        cs: CSSStyleDeclaration,
        rect: DOMRect,
      ): number => {
        const minSide = Math.max(0, Math.min(rect.width, rect.height));
        const corners = [
          cs.borderTopLeftRadius,
          cs.borderTopRightRadius,
          cs.borderBottomRightRadius,
          cs.borderBottomLeftRadius,
        ];
        let maxR = 0;
        for (const raw of corners) {
          if (!raw) continue;
          const first = raw.trim().split(/\s+/)[0] ?? '';
          if (first.endsWith('%')) {
            const pct = Number.parseFloat(first);
            if (Number.isFinite(pct)) {
              maxR = Math.max(maxR, (pct / 100) * minSide);
            }
          } else {
            const px = Number.parseFloat(first);
            if (Number.isFinite(px)) {
              maxR = Math.max(maxR, px);
            }
          }
        }
        return Math.round(maxR * 100) / 100;
      };

      const parseBoxShadowBlurPx = (raw: string): number => {
        if (!raw || raw === 'none') {
          return 0;
        }
        const stripped = raw
          .replace(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)/gi, ' ')
          .replace(/#[0-9a-f]{3,8}/gi, ' ');
        const layers = stripped.split(',');
        let maxBlur = 0;
        for (const layer of layers) {
          const lengths = layer.match(/-?(?:\d+\.?\d*|\.\d+)px/gi);
          if (lengths && lengths.length >= 3) {
            const blur = Number.parseFloat(lengths[2] ?? '0');
            if (Number.isFinite(blur) && blur > maxBlur) {
              maxBlur = blur;
            }
          }
        }
        return Math.round(maxBlur * 100) / 100;
      };

      const isVisibleStyle = (cs: CSSStyleDeclaration, r: DOMRect): boolean => {
        if (r.width <= 0 || r.height <= 0) {
          return false;
        }
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          return false;
        }
        const op = Number.parseFloat(cs.opacity);
        if (Number.isFinite(op) && op <= 0.01) {
          return false;
        }
        return true;
      };

      const parseRgbString = (
        raw: string,
      ): { r: number; g: number; b: number; a: number } | null => {
        const m =
          /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/.exec(
            raw,
          );
        if (!m) {
          return null;
        }
        return {
          r: Number.parseFloat(m[1] ?? '0'),
          g: Number.parseFloat(m[2] ?? '0'),
          b: Number.parseFloat(m[3] ?? '0'),
          a: m[4] !== undefined ? Number.parseFloat(m[4]) : 1,
        };
      };

      const isStrongRed = (raw: string): boolean => {
        const c = parseRgbString(raw);
        if (!c || c.a <= 0.1) {
          return false;
        }
        return c.r >= 165 && c.r - c.g >= 60 && c.r - c.b >= 60;
      };

      const hasVisibleBg = (cs: CSSStyleDeclaration): boolean => {
        const c = parseRgbString(cs.backgroundColor);
        return c !== null && c.a > 0.05;
      };

      const hasVisibleBorder = (cs: CSSStyleDeclaration): boolean => {
        const widths = [
          Number.parseFloat(cs.borderTopWidth) || 0,
          Number.parseFloat(cs.borderRightWidth) || 0,
          Number.parseFloat(cs.borderBottomWidth) || 0,
          Number.parseFloat(cs.borderLeftWidth) || 0,
        ];
        if (!widths.some((w) => w > 0.5)) {
          return false;
        }
        const colors = [
          cs.borderTopColor,
          cs.borderRightColor,
          cs.borderBottomColor,
          cs.borderLeftColor,
        ];
        return colors.some((raw) => {
          const c = parseRgbString(raw);
          return c !== null && c.a > 0.05;
        });
      };

      const getAttrHint = (el: Element): string => {
        const cls = typeof el.className === 'string' ? el.className : '';
        const role = el.getAttribute('role') ?? '';
        const id = el.id ?? '';
        const dataChrome = el.getAttribute('data-chrome') ?? '';
        const dataFloating = el.getAttribute('data-floating') ?? '';
        return `${el.tagName.toLowerCase()} ${id} ${cls} ${role} ${dataChrome} ${dataFloating}`.toLowerCase();
      };

      // 1. Legacy element list + extended computed style telemetry
      const nodes = Array.from(
        document.querySelectorAll(
          'button,a,input,textarea,select,label,h1,h2,h3,h4,h5,h6,p,div,span,header,footer,aside,nav,section,main',
        ),
      );
      const elements: PostSessionElementGeometry[] = [];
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

        const dataRole =
          el.getAttribute('data-role') ||
          el.getAttribute('data-ws-role') ||
          el.getAttribute('data-bay') ||
          el.getAttribute('role') ||
          undefined;
        const clsStr =
          typeof el.className === 'string' && el.className.trim().length > 0
            ? el.className.trim()
            : undefined;

        elements.push({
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
          borderRadiusPx: parseBorderRadiusPx(cs, rect),
          boxShadowBlurPx: parseBoxShadowBlurPx(cs.boxShadow),
          fontVariantNumeric: cs.fontVariantNumeric,
          fontFamily: cs.fontFamily,
          backgroundColor: cs.backgroundColor,
          borderTopWidthPx: Number.parseFloat(cs.borderTopWidth) || 0,
          borderTopColor: cs.borderTopColor,
          borderRightWidthPx: Number.parseFloat(cs.borderRightWidth) || 0,
          borderBottomWidthPx: Number.parseFloat(cs.borderBottomWidth) || 0,
          borderLeftWidthPx: Number.parseFloat(cs.borderLeftWidth) || 0,
          ...(dataRole ? { dataRole } : {}),
          ...(el.id ? { id: el.id } : {}),
          ...(clsStr ? { className: clsStr } : {}),
        });
      }

      // 2. Floating layers (modals, dialogs, popovers, menus, dropdowns, tooltips)
      const floatingElements: Element[] = [];
      const floatingLayers: PostSessionFloatingLayer[] = [];
      const floatingCandidates = Array.from(
        document.querySelectorAll(
          'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [aria-modal="true"], [data-floating], .modal, .dialog, .popover, .dropdown-menu, .dropdown, .context-menu, .menu, .tooltip',
        ),
      );

      for (const el of floatingCandidates) {
        if (floatingElements.some((parent) => parent.contains(el))) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        if (!isVisibleStyle(cs, rect)) {
          continue;
        }
        // Skip full-viewport dimmed modal backdrops (they wrap the modal or sit behind it)
        const hint = getAttrHint(el);
        if (
          hint.includes('backdrop') ||
          hint.includes('scrim') ||
          (rect.width >= vw - 2 && rect.height >= vh - 2 && el.children.length > 0 && !hint.includes('modal-panel'))
        ) {
          continue;
        }

        const role = (el.getAttribute('role') ?? '').toLowerCase();
        const dataFloating = (el.getAttribute('data-floating') ?? '').toLowerCase();
        let kind: FloatingLayerKind = 'modal';
        if (role === 'tooltip' || hint.includes('tooltip') || dataFloating === 'tooltip') {
          kind = 'tooltip';
        } else if (hint.includes('dropdown') || dataFloating === 'dropdown') {
          kind = 'dropdown';
        } else if (role === 'menu' || role === 'listbox' || hint.includes('menu') || dataFloating === 'menu') {
          kind = 'menu';
        } else if (hint.includes('popover') || dataFloating === 'popover') {
          kind = 'popover';
        } else if (role === 'dialog' || role === 'alertdialog' || el.tagName.toLowerCase() === 'dialog') {
          kind = 'dialog';
        }

        const scrollableY =
          cs.overflowY === 'auto' ||
          cs.overflowY === 'scroll';
        const contentHeight = Math.max(el.scrollHeight, Math.round(rect.height));

        // Locate close button inside the floating layer
        const closeCandidates = Array.from(
          el.querySelectorAll(
            'button, [role="button"], [data-close], .close, .modal-close, .close-btn',
          ),
        );
        let closeBtn: Element | null = null;
        let closeRect: DOMRect | null = null;
        for (const cand of closeCandidates) {
          const cRect = cand.getBoundingClientRect();
          const cCs = window.getComputedStyle(cand);
          if (!isVisibleStyle(cCs, cRect)) {
            continue;
          }
          const aria = (cand.getAttribute('aria-label') ?? '').toLowerCase();
          const txt = (cand.textContent ?? '').trim().toLowerCase();
          const cHint = getAttrHint(cand);
          const looksLikeClose =
            cand.hasAttribute('data-close') ||
            aria.includes('close') ||
            aria.includes('fechar') ||
            cHint.includes('close') ||
            txt === '×' ||
            txt === '✕' ||
            txt === '✖' ||
            txt === 'x' ||
            txt === 'close' ||
            txt === 'fechar';
          if (looksLikeClose) {
            closeBtn = cand;
            closeRect = cRect;
            break;
          }
        }

        const obscuringLayerBoxes: GeometryBox[] = [];
        if (closeBtn && closeRect) {
          const samplePoints: readonly [number, number][] = [
            [closeRect.x + closeRect.width / 2, closeRect.y + closeRect.height / 2],
            [closeRect.x + 2, closeRect.y + 2],
            [closeRect.right - 2, closeRect.y + 2],
            [closeRect.x + 2, closeRect.bottom - 2],
            [closeRect.right - 2, closeRect.bottom - 2],
          ];
          const seenObscuring = new Set<Element>();
          for (const [px, py] of samplePoints) {
            if (px < 0 || py < 0 || px >= vw || py >= vh) {
              continue;
            }
            const hit = document.elementFromPoint(px, py);
            if (
              hit &&
              hit !== closeBtn &&
              !closeBtn.contains(hit) &&
              !seenObscuring.has(hit)
            ) {
              seenObscuring.add(hit);
              const hRect = hit.getBoundingClientRect();
              if (hRect.width > 0 && hRect.height > 0) {
                obscuringLayerBoxes.push(toBox(hRect));
              }
            }
          }
        }

        floatingElements.push(el);
        floatingLayers.push({
          kind,
          box: toBox(rect),
          scrollableY,
          contentHeight,
          ...(closeRect ? { closeButtonBox: toBox(closeRect) } : {}),
          ...(obscuringLayerBoxes.length > 0 ? { obscuringLayerBoxes } : {}),
        });
      }

      const isInsideFloating = (el: Element): number | undefined => {
        for (let i = 0; i < floatingElements.length; i++) {
          const fl = floatingElements[i];
          if (fl && (fl === el || fl.contains(el))) {
            return i;
          }
        }
        return undefined;
      };

      // 3. Chrome panels (fixed/docked topbar, sidebar, inspector, bottom-dock, drawer)
      const chromeElements: Element[] = [];
      const chromePanels: PostSessionChromePanel[] = [];
      const chromeCandidates = Array.from(
        document.querySelectorAll(
          'header, nav, aside, footer, [role="banner"], [role="navigation"], [role="complementary"], [role="contentinfo"], [role="toolbar"], [data-chrome], [data-ws-bridge], .topbar, .navbar, .header, .sidebar, .left-rail, .right-rail, .inspector, .bottom-dock, .dock, .footer, .drawer, .ws-top-bridge, .ws-bottom-bridge, div, section',
        ),
      );

      for (const el of chromeCandidates) {
        if (isInsideFloating(el) !== undefined) {
          continue;
        }
        if (chromeElements.some((existing) => existing.contains(el))) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        if (!isVisibleStyle(cs, rect)) {
          continue;
        }
        // Ignore full-screen wrappers
        if (rect.width >= vw * 0.92 && rect.height >= vh * 0.92) {
          continue;
        }

        const tag = el.tagName.toLowerCase();
        const hint = getAttrHint(el);
        const explicitRole = (
          el.getAttribute('data-chrome') ||
          el.getAttribute('data-ws-bridge') ||
          ''
        ).toLowerCase();
        const isFixedOrSticky =
          cs.position === 'fixed' || cs.position === 'sticky';
        const isSemanticChrome =
          tag === 'header' ||
          tag === 'nav' ||
          tag === 'aside' ||
          tag === 'footer' ||
          explicitRole.length > 0 ||
          /\b(topbar|navbar|sidebar|inspector|bottom-dock|dock|drawer|rail|chrome|ws-top-bridge|ws-bottom-bridge|top-bridge|bottom-bridge|master-bridge)\b/.test(
            hint,
          );

        if (!isFixedOrSticky && !isSemanticChrome) {
          continue;
        }

        let role: ChromePanelRole | null = null;
        if (
          explicitRole === 'drawer' ||
          hint.includes('drawer') ||
          hint.includes('slideout')
        ) {
          role = 'drawer';
        } else if (
          explicitRole === 'top' ||
          (rect.top <= 4 &&
            rect.width >= vw * 0.5 &&
            rect.height <= vh * 0.85 &&
            (isSemanticChrome || isFixedOrSticky))
        ) {
          role = 'top';
        } else if (
          explicitRole === 'bottom' ||
          (rect.bottom >= vh - 4 &&
            rect.width >= vw * 0.5 &&
            rect.height <= vh * 0.85 &&
            (isSemanticChrome || isFixedOrSticky))
        ) {
          role = 'bottom';
        } else if (
          explicitRole === 'left' ||
          (rect.left <= 4 &&
            rect.height >= vh * 0.35 &&
            rect.width <= vw * 0.85 &&
            (isSemanticChrome || isFixedOrSticky))
        ) {
          role = 'left';
        } else if (
          explicitRole === 'right' ||
          (rect.right >= vw - 4 &&
            rect.height >= vh * 0.35 &&
            rect.width <= vw * 0.85 &&
            (isSemanticChrome || isFixedOrSticky))
        ) {
          role = 'right';
        }

        if (!role) {
          continue;
        }

        chromeElements.push(el);
        chromePanels.push({
          role,
          box: toBox(rect),
          tag,
          ...(el.id ? { id: el.id } : {}),
        });
      }

      // 4. Containers (cards, panels, grouped sections)
      const containerElements: Element[] = [];
      const containers: PostSessionContainer[] = [];
      const containerCandidates = Array.from(
        document.querySelectorAll(
          'section, article, main, aside, form, fieldset, ul, ol, div, [role="group"], [role="region"], [role="list"], .card, .panel, .group, [data-group]',
        ),
      );

      for (const el of containerCandidates.slice(0, 300)) {
        if (chromeElements.includes(el)) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        if (!isVisibleStyle(cs, rect)) {
          continue;
        }
        if (rect.width < 20 || rect.height < 16) {
          continue;
        }
        const pTop = Number.parseFloat(cs.paddingTop) || 0;
        const pRight = Number.parseFloat(cs.paddingRight) || 0;
        const pBottom = Number.parseFloat(cs.paddingBottom) || 0;
        const pLeft = Number.parseFloat(cs.paddingLeft) || 0;
        const paddingSum = pTop + pRight + pBottom + pLeft;

        const hint = getAttrHint(el);
        const hasVisualBoundary =
          hasVisibleBg(cs) ||
          hasVisibleBorder(cs) ||
          cs.boxShadow !== 'none' ||
          /\b(card|panel|group|tile|box)\b/.test(hint) ||
          el.hasAttribute('data-group');

        // Skip unstyled full-viewport wrappers
        if (
          rect.width >= vw - 2 &&
          rect.height >= vh - 2 &&
          !hasVisualBoundary &&
          paddingSum === 0
        ) {
          continue;
        }

        const childBoxes: GeometryBox[] = [];
        for (const child of Array.from(el.children)) {
          const cRect = child.getBoundingClientRect();
          const cCs = window.getComputedStyle(child);
          if (isVisibleStyle(cCs, cRect)) {
            childBoxes.push(toBox(cRect));
          }
        }

        const rawGap = Number.parseFloat(cs.gap || cs.columnGap || cs.rowGap);
        const gapPx = Number.isFinite(rawGap) && rawGap > 0 ? rawGap : undefined;

        if (!hasVisualBoundary && paddingSum === 0 && gapPx === undefined && childBoxes.length < 2) {
          continue;
        }

        let innerContentBox: GeometryBox | undefined;
        if (childBoxes.length > 0) {
          let minX = Number.POSITIVE_INFINITY;
          let minY = Number.POSITIVE_INFINITY;
          let maxX = Number.NEGATIVE_INFINITY;
          let maxY = Number.NEGATIVE_INFINITY;
          for (const cb of childBoxes) {
            if (cb.x < minX) minX = cb.x;
            if (cb.y < minY) minY = cb.y;
            if (cb.x + cb.width > maxX) maxX = cb.x + cb.width;
            if (cb.y + cb.height > maxY) maxY = cb.y + cb.height;
          }
          if (Number.isFinite(minX) && Number.isFinite(minY)) {
            innerContentBox = {
              x: minX,
              y: minY,
              width: Math.max(0, maxX - minX),
              height: Math.max(0, maxY - minY),
            };
          }
        } else if (paddingSum > 0) {
          innerContentBox = {
            x: rect.x + pLeft,
            y: rect.y + pTop,
            width: Math.max(0, rect.width - pLeft - pRight),
            height: Math.max(0, rect.height - pTop - pBottom),
          };
        }

        let parentContainerIndex: number | undefined;
        for (let i = containerElements.length - 1; i >= 0; i--) {
          const candParent = containerElements[i];
          if (candParent && candParent.contains(el)) {
            parentContainerIndex = i;
            break;
          }
        }

        const groupId =
          el.getAttribute('data-group') ||
          el.id ||
          (typeof el.className === 'string' && el.className.trim().length > 0
            ? el.className.trim().split(/\s+/)[0]
            : undefined);

        const inFloatingLayerIndex = isInsideFloating(el);
        const containerRadiusPx = parseBorderRadiusPx(cs, rect);
        const containerShadowBlurPx = parseBoxShadowBlurPx(cs.boxShadow);
        const containerBorderTopPx = Number.parseFloat(cs.borderTopWidth) || 0;
        const bayRole =
          el.getAttribute('data-bay') ||
          el.getAttribute('data-ws-bay') ||
          el.getAttribute('data-panel') ||
          el.getAttribute('data-role') ||
          undefined;
        const explicitDockedBay =
          el.hasAttribute('data-bay') ||
          el.hasAttribute('data-ws-bay') ||
          el.getAttribute('data-docked') === 'true' ||
          /\b(ws-bay|docked-bay|dock-bay|bay|channel-strip|rack-bay|timeline-bay|browser-bay|inspector-bay|mixer-bay)\b/.test(
            hint,
          );
        const isCenteredWebColumn =
          rect.x > vw * 0.12 && vw - (rect.x + rect.width) > vw * 0.12;
        const implicitDockedBay =
          inFloatingLayerIndex === undefined &&
          hasVisualBoundary &&
          containerRadiusPx <= 8 &&
          containerShadowBlurPx <= 12 &&
          rect.width >= 60 &&
          rect.height >= 40 &&
          !isCenteredWebColumn;
        const isDockedBay =
          inFloatingLayerIndex === undefined && (explicitDockedBay || implicitDockedBay);

        containerElements.push(el);
        containers.push({
          box: toBox(rect),
          padding: {
            top: Math.round(pTop * 100) / 100,
            right: Math.round(pRight * 100) / 100,
            bottom: Math.round(pBottom * 100) / 100,
            left: Math.round(pLeft * 100) / 100,
          },
          childBoxes,
          hasVisualBoundary,
          borderRadiusPx: containerRadiusPx,
          boxShadowBlurPx: containerShadowBlurPx,
          borderTopWidthPx: containerBorderTopPx,
          borderTopColor: cs.borderTopColor,
          backgroundColor: cs.backgroundColor,
          isDockedBay,
          ...(bayRole ? { bayRole } : {}),
          ...(groupId ? { groupId } : {}),
          ...(innerContentBox ? { innerContentBox } : {}),
          ...(parentContainerIndex !== undefined ? { parentContainerIndex } : {}),
          ...(gapPx !== undefined ? { gapPx } : {}),
          ...(inFloatingLayerIndex !== undefined ? { inFloatingLayerIndex } : {}),
        });
      }

      // 5. Clickables (buttons, links, tabs, controls)
      const clickables: PostSessionClickable[] = [];
      const clickableCandidates = Array.from(
        document.querySelectorAll(
          'button, a, [role="button"], [role="tab"], [role="menuitem"], input[type="button"], input[type="submit"], input[type="reset"], select',
        ),
      );

      for (const el of clickableCandidates.slice(0, 300)) {
        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        if (!isVisibleStyle(cs, rect)) {
          continue;
        }
        const tag = el.tagName.toLowerCase();
        // Skip pure inline prose anchor inside paragraph with no padding/bg/border
        if (
          tag === 'a' &&
          cs.display === 'inline' &&
          !hasVisibleBg(cs) &&
          !hasVisibleBorder(cs) &&
          el.parentElement?.tagName.toLowerCase() === 'p'
        ) {
          continue;
        }

        const inputVal =
          el instanceof HTMLInputElement ? el.value : '';
        const label = (
          el.getAttribute('aria-label') ||
          (el instanceof HTMLElement ? el.innerText : '') ||
          el.textContent ||
          inputVal ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();

        const hint = getAttrHint(el);
        const isDestructive =
          el.getAttribute('data-destructive') === 'true' ||
          /\b(danger|destructive|delete|remove|destroy|btn-red|critical)\b/.test(
            hint,
          ) ||
          /\b(delete|remove|reset|destroy|excluir|apagar|erase|purge|drop)\b/i.test(
            label,
          ) ||
          isStrongRed(cs.backgroundColor) ||
          isStrongRed(cs.color);

        const isDenseToolbar =
          el.closest(
            '[data-density="dense"], [data-dense="true"], .dense, .toolbar, .daw-bar, .nle-bar, [role="toolbar"]',
          ) !== null;

        const inFloatingLayerIndex = isInsideFloating(el);

        clickables.push({
          box: toBox(rect),
          label,
          isDestructive,
          isDenseToolbar,
          ...(inFloatingLayerIndex !== undefined ? { inFloatingLayerIndex } : {}),
        });
      }

      // 6. Visible textNodes + tabular-nums telemetry
      const textNodes: PostSessionTextNode[] = [];
      const textCandidates = Array.from(
        document.querySelectorAll(
          'button, a, label, h1, h2, h3, h4, h5, h6, p, span, li, td, th, code, [role="tab"], [role="menuitem"], div',
        ),
      );

      const monoFontRe =
        /\b(mono|consolas|courier|fira\s*code|jetbrains|sf\s*mono|menlo|monaco|roboto\s*mono|ibm\s*plex\s*mono|cascadia|ui-monospace)\b/i;
      const strictNumericRe =
        /^\s*[+\-~]?[\d]+(?:[:.,/][\d]+)*(?:\s*(?:db|hz|khz|mhz|ms|s|bpm|%|lufs|px|fps|bar|beat))?\s*$/i;
      let strictNumericCount = 0;
      let strictTabularCount = 0;
      let fallbackNumericCount = 0;
      let fallbackTabularCount = 0;

      for (const el of textCandidates.slice(0, 400)) {
        const rect = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        if (!isVisibleStyle(cs, rect)) {
          continue;
        }

        let directText = '';
        for (const child of Array.from(el.childNodes)) {
          if (child.nodeType === 3 && child.textContent) {
            directText += child.textContent;
          }
        }
        const trimmedDirect = directText.replace(/\s+/g, ' ').trim();
        const fallbackLeafText =
          el.children.length === 0
            ? (el.textContent ?? '').replace(/\s+/g, ' ').trim()
            : '';
        const text = trimmedDirect.length > 0 ? trimmedDirect : fallbackLeafText;
        if (text.length === 0) {
          continue;
        }

        const isTabularStyle =
          cs.fontVariantNumeric.includes('tabular-nums') ||
          cs.fontFeatureSettings.includes('tnum') ||
          monoFontRe.test(cs.fontFamily);
        const clsStr = typeof el.className === 'string' ? el.className : '';
        const isStrictNumeric =
          strictNumericRe.test(text) ||
          el.hasAttribute('data-numeric') ||
          /\b(ws-tabular|tabular|timecode|meter-readout|bpm|readout)\b/i.test(
            clsStr,
          );
        if (isStrictNumeric && /\d/.test(text)) {
          strictNumericCount++;
          if (isTabularStyle) {
            strictTabularCount++;
          }
        } else if (text.length <= 32 && /\d/.test(text)) {
          fallbackNumericCount++;
          if (isTabularStyle) {
            fallbackTabularCount++;
          }
        }

        const scrollW = el.scrollWidth;
        const clientW = el.clientWidth;
        const hasEllipsisOverflow =
          (cs.textOverflow === 'ellipsis' && scrollW > clientW + 1) ||
          (scrollW > clientW + 2 &&
            (cs.overflowX === 'hidden' || cs.overflowX === 'clip')) ||
          text.endsWith('...') ||
          text.endsWith('…');

        textNodes.push({
          text,
          box: toBox(rect),
          scrollWidth: scrollW,
          clientWidth: clientW,
          hasEllipsisOverflow,
        });
      }

      const numericElementCount =
        strictNumericCount > 0 ? strictNumericCount : fallbackNumericCount;
      const tabularNumericElementCount =
        strictNumericCount > 0 ? strictTabularCount : fallbackTabularCount;
      const hasTabularNums =
        numericElementCount > 0 &&
        tabularNumericElementCount >= Math.ceil(numericElementCount * 0.8);

      // 7. Scrollbar & Master Bridge workstation metadata
      let hasCustomDarkScrollbarCss = false;
      let hasWideLightScrollbarCss = false;
      const isDarkColorStr = (raw: string): boolean => {
        const c = parseRgbString(raw);
        if (!c || c.a <= 0.05) return false;
        const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
        return lum <= 0.25;
      };
      const isLightColorStr = (raw: string): boolean => {
        const c = parseRgbString(raw);
        if (!c || c.a <= 0.05) return false;
        const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
        return lum >= 0.45;
      };

      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of Array.from(rules)) {
          if (!(rule instanceof CSSStyleRule)) continue;
          const sel = rule.selectorText || '';
          if (!sel.includes('scrollbar')) continue;
          const wVal = Number.parseFloat(rule.style.width || '');
          const hVal = Number.parseFloat(rule.style.height || '');
          const bg = rule.style.backgroundColor || rule.style.background || '';
          if ((Number.isFinite(wVal) && wVal <= 10) || (Number.isFinite(hVal) && hVal <= 10)) {
            hasCustomDarkScrollbarCss = true;
          }
          if ((Number.isFinite(wVal) && wVal > 12) || (Number.isFinite(hVal) && hVal > 12)) {
            if (!bg || !isDarkColorStr(bg)) {
              hasWideLightScrollbarCss = true;
            }
          }
          if (bg && isDarkColorStr(bg)) {
            hasCustomDarkScrollbarCss = true;
          }
          if (bg && isLightColorStr(bg) && (sel.includes('track') || sel.includes('scrollbar'))) {
            hasWideLightScrollbarCss = true;
          }
        }
      }

      let detectedWideLightScrollbar = hasWideLightScrollbarCss;
      let hasCustomDarkScrollbar = hasCustomDarkScrollbarCss;
      const scrollCandidates = [
        document.documentElement,
        document.body,
        ...Array.from(document.querySelectorAll('div, section, aside, main, ul')).slice(0, 120),
      ].filter((el): el is HTMLElement => el instanceof HTMLElement);

      for (const el of scrollCandidates) {
        const cs = window.getComputedStyle(el);
        const overflowY = cs.overflowY;
        const overflowX = cs.overflowX;
        const canScrollY =
          (overflowY === 'scroll' || overflowY === 'auto') &&
          (overflowY === 'scroll' || el.scrollHeight > el.clientHeight + 1);
        const canScrollX =
          (overflowX === 'scroll' || overflowX === 'auto') &&
          (overflowX === 'scroll' || el.scrollWidth > el.clientWidth + 1);
        if (!canScrollY && !canScrollX) continue;

        const bL = Number.parseFloat(cs.borderLeftWidth) || 0;
        const bR = Number.parseFloat(cs.borderRightWidth) || 0;
        const bT = Number.parseFloat(cs.borderTopWidth) || 0;
        const bB = Number.parseFloat(cs.borderBottomWidth) || 0;
        const gutterW = canScrollY ? el.offsetWidth - el.clientWidth - bL - bR : 0;
        const gutterH = canScrollX ? el.offsetHeight - el.clientHeight - bT - bB : 0;
        const maxGutter = Math.max(gutterW, gutterH);

        if (cs.scrollbarWidth === 'thin') {
          hasCustomDarkScrollbar = true;
        }
        if (maxGutter > 12 && !hasCustomDarkScrollbarCss && cs.scrollbarWidth !== 'thin') {
          detectedWideLightScrollbar = true;
        } else if (maxGutter > 0 && maxGutter <= 10 && hasCustomDarkScrollbarCss) {
          hasCustomDarkScrollbar = true;
        }
      }

      let topBridgeHeightPx = 0;
      let bottomBridgeHeightPx = 0;
      for (const p of chromePanels) {
        if (p.role === 'top' && p.box.width >= vw * 0.85 && p.box.height >= 24 && p.box.height <= 68) {
          topBridgeHeightPx = Math.max(topBridgeHeightPx, Math.round(p.box.height * 100) / 100);
        }
        if (p.role === 'bottom' && p.box.width >= vw * 0.85 && p.box.height >= 20 && p.box.height <= 56) {
          bottomBridgeHeightPx = Math.max(bottomBridgeHeightPx, Math.round(p.box.height * 100) / 100);
        }
      }
      const hasTopMasterBridge = topBridgeHeightPx > 0;
      const hasBottomMasterBridge = bottomBridgeHeightPx > 0;
      const hasCustomContextMenuHint =
        document.querySelector('[data-context-menu], .ws-context-menu, .context-menu, [role="menu"]') !== null ||
        document.body?.hasAttribute('oncontextmenu') === true;

      // 8. Tactile Context & Popup Signals (Stage 3 / v0.2.0)
      const menuEls = Array.from(
        document.querySelectorAll('[role="menu"], .context-menu, .ws-context-menu, [data-context-menu]'),
      );
      const contextMenuLayers: PostSessionContextMenuLayer[] = [];
      let slidersInMenus = 0;

      for (const mEl of menuEls) {
        const mRect = mEl.getBoundingClientRect();
        const mCs = window.getComputedStyle(mEl);
        if (!isVisibleStyle(mCs, mRect)) continue;
        const edgeMarginPx = Math.round(
          Math.min(mRect.left, mRect.top, vw - mRect.right, vh - mRect.bottom) * 100,
        ) / 100;
        const sliderNodes = Array.from(
          mEl.querySelectorAll('input[type="range"], [role="slider"], [data-micro-slider]'),
        ).filter((s) => {
          const sr = s.getBoundingClientRect();
          return isVisibleStyle(window.getComputedStyle(s), sr);
        });
        slidersInMenus += sliderNodes.length;

        const itemNodes = Array.from(
          mEl.querySelectorAll('button, [role="menuitem"], [role="button"], [data-tier]'),
        ).filter((it) => {
          const ir = it.getBoundingClientRect();
          return isVisibleStyle(window.getComputedStyle(it), ir);
        });
        const itemLabels: string[] = [];
        let quickActionCount = 0;
        let smartActionCount = 0;
        let hasCoachmarkTrigger = false;

        for (const it of itemNodes) {
          const txt = (it.getAttribute('aria-label') || it.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length > 0) itemLabels.push(txt);
          const tier = it.getAttribute('data-tier');
          const isCoach =
            it.hasAttribute('data-coachmark-trigger') ||
            /mostrar na m[aã]o|show me|hands-on|coachmark/i.test(txt);
          if (isCoach) {
            hasCoachmarkTrigger = true;
          }
          if (tier === '3' || isCoach || /\b(smart|ia|ai|sugerir|suggest|auto)\b/i.test(txt)) {
            smartActionCount++;
          } else if (tier !== '2') {
            quickActionCount++;
          }
        }

        contextMenuLayers.push({
          box: toBox(mRect),
          edgeMarginPx,
          quickActionCount,
          sliderCount: sliderNodes.length,
          smartActionCount,
          hasCoachmarkTrigger,
          itemLabels,
        });
      }

      const checkboxCount = Array.from(
        document.querySelectorAll('input[type="checkbox"], [role="checkbox"]'),
      ).filter((cb) => isVisibleStyle(window.getComputedStyle(cb), cb.getBoundingClientRect())).length;

      const decisionActionButtons: string[] = [];
      const seenActionLabels = new Set<string>();
      for (const c of clickables) {
        if (
          c.inFloatingLayerIndex !== undefined ||
          /\b(aplicar|aceitar|manter|apply|accept|keep|antes|depois|before|after|hold|auto-resgatar|auto-rescue|corrigir|reconectar|fix|mostrar na m[aã]o|show me)\b/i.test(
            c.label,
          )
        ) {
          if (c.label.length > 0 && !seenActionLabels.has(c.label)) {
            seenActionLabels.add(c.label);
            decisionActionButtons.push(c.label);
          }
        }
      }

      const progressScoreBarCount = Array.from(
        document.querySelectorAll('progress, [role="progressbar"], [role="meter"], [data-score-bar], .score-bar, .progress-bar'),
      ).filter((pb) => isVisibleStyle(window.getComputedStyle(pb), pb.getBoundingClientRect())).length;

      const coachmarkSpotlights: PostSessionCoachmarkSpotlight[] = [];
      const coachCandidates = Array.from(
        document.querySelectorAll('[data-coachmark], [data-spotlight], .coachmark, .spotlight'),
      );
      for (const cEl of coachCandidates) {
        const cRect = cEl.getBoundingClientRect();
        const cCs = window.getComputedStyle(cEl);
        if (!isVisibleStyle(cCs, cRect)) continue;
        const hasCutout =
          cEl.hasAttribute('data-cutout') ||
          cCs.clipPath !== 'none' ||
          cCs.boxShadow.includes('9999px') ||
          cEl.querySelector('[data-cutout], .spotlight-cutout, .cutout') !== null ||
          (cCs.outlineWidth !== '0px' && cCs.outlineStyle !== 'none');
        const targetRef =
          cEl.getAttribute('data-target') ||
          cEl.getAttribute('data-anchor') ||
          cEl.getAttribute('aria-describedby') ||
          '';
        let targetAnchorEl: Element | null = null;
        if (targetRef.trim().length > 0) {
          targetAnchorEl =
            document.getElementById(targetRef.replace(/^#/, '')) ||
            document.querySelector(targetRef);
        }
        if (!targetAnchorEl) {
          targetAnchorEl = cEl.querySelector('[data-target-anchor]');
        }
        const targetRect = targetAnchorEl ? targetAnchorEl.getBoundingClientRect() : null;
        const hasTargetAnchor =
          targetRect !== null && isVisibleStyle(window.getComputedStyle(targetAnchorEl!), targetRect);
        const stepAttr = cEl.getAttribute('data-step') || '';
        const textCombined = `${stepAttr} ${cEl.textContent ?? ''}`.replace(/\s+/g, ' ').trim();
        const stepMatch = /\b(\d+\s*\/\s*\d+)\b/.exec(textCombined);

        coachmarkSpotlights.push({
          box: toBox(cRect),
          hasCutout,
          hasTargetAnchor,
          ...(targetRect && hasTargetAnchor ? { targetAnchorBox: toBox(targetRect) } : {}),
          ...(stepMatch?.[1] ? { stepProgressText: stepMatch[1] } : {}),
        });
      }

      const trafficLightBadges: PostSessionTrafficLightBadge[] = [];
      const tlSeen = new Set<Element>();
      const tlCandidates = Array.from(
        document.querySelectorAll('[data-traffic-light], [data-status], .traffic-light, .status-pill, [role="status"], span, div'),
      );
      for (const tlEl of tlCandidates.slice(0, 250)) {
        if (tlSeen.has(tlEl)) continue;
        const tlRect = tlEl.getBoundingClientRect();
        const tlCs = window.getComputedStyle(tlEl);
        if (!isVisibleStyle(tlCs, tlRect)) continue;
        const rawStatus = (tlEl.getAttribute('data-traffic-light') || tlEl.getAttribute('data-status') || '').toLowerCase();
        const txt = (tlEl.textContent ?? '').replace(/\s+/g, ' ').trim();
        const hasEmoji = /[🟢🟡🔴]/.test(txt);
        const isExplicitTl =
          rawStatus.length > 0 ||
          tlEl.classList.contains('traffic-light') ||
          tlEl.classList.contains('status-pill') ||
          (hasEmoji && txt.length <= 80);
        if (!isExplicitTl) continue;
        tlSeen.add(tlEl);

        let status: 'ok' | 'warn' | 'critical' | 'unknown' = 'unknown';
        if (rawStatus === 'ok' || rawStatus === 'green' || txt.includes('🟢')) {
          status = 'ok';
        } else if (rawStatus === 'warn' || rawStatus === 'warning' || rawStatus === 'amber' || rawStatus === 'yellow' || txt.includes('🟡')) {
          status = 'warn';
        } else if (rawStatus === 'critical' || rawStatus === 'error' || rawStatus === 'red' || txt.includes('🔴')) {
          status = 'critical';
        }
        trafficLightBadges.push({
          box: toBox(tlRect),
          status,
          label: txt.slice(0, 120),
        });
      }

      const errorTextBlocks: string[] = [];
      const errorSeen = new Set<string>();
      const errCandidates = Array.from(
        document.querySelectorAll('[role="alert"], [data-error], .error, .error-panel, pre, code'),
      );
      for (const eEl of errCandidates) {
        const eRect = eEl.getBoundingClientRect();
        if (!isVisibleStyle(window.getComputedStyle(eEl), eRect)) continue;
        const txt = (eEl.textContent ?? '').trim();
        if (txt.length > 0 && !errorSeen.has(txt)) {
          errorSeen.add(txt);
          errorTextBlocks.push(txt);
        }
      }

      const aiProseBlocks: PostSessionAiProseBlock[] = [];
      const aiProseCandidates = Array.from(
        document.querySelectorAll(
          '[data-ai-panel] p, [data-ai-sheet] p, [data-ai-drawer] p, [data-ai-prose], .ai-prose, [role="dialog"] p, dialog[open] p, .modal p, .sheet p, .drawer p',
        ),
      );
      for (const pEl of aiProseCandidates) {
        const pRect = pEl.getBoundingClientRect();
        const pCs = window.getComputedStyle(pEl);
        if (!isVisibleStyle(pCs, pRect)) continue;
        const txt = (pEl.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt.length === 0) continue;
        const lh = Number.parseFloat(pCs.lineHeight) || (Number.parseFloat(pCs.fontSize) || 14) * 1.4;
        const lineCount = Math.max(1, Math.round(pRect.height / Math.max(8, lh)));
        const insideFloatingLayer = isInsideFloating(pEl) !== undefined;
        const parentScope = pEl.closest('[data-ai-panel], [data-ai-sheet], [data-ai-drawer], [role="dialog"], dialog[open], .modal, .sheet, .drawer') ?? pEl.parentElement;
        const hasVisualHierarchySibling =
          parentScope !== null &&
          parentScope.querySelector('progress, [role="progressbar"], [role="meter"], [data-score-bar], .score-bar, .progress-bar, input[type="checkbox"], [role="checkbox"]') !== null;

        aiProseBlocks.push({
          text: txt,
          charCount: txt.length,
          lineCount,
          insideFloatingLayer,
          hasVisualHierarchySibling,
        });
      }

      const shortcutHintTexts: string[] = [];
      const shortcutCandidates = Array.from(
        document.querySelectorAll('kbd, [data-shortcut], .shortcut-hint, [data-shortcuts]'),
      );
      for (const sEl of shortcutCandidates) {
        if (!isVisibleStyle(window.getComputedStyle(sEl), sEl.getBoundingClientRect())) continue;
        const txt = (sEl.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt.length > 0) shortcutHintTexts.push(txt);
      }

      return {
        elements,
        chromePanels,
        containers,
        clickables,
        textNodes,
        floatingLayers,
        workstationMeta: {
          hasTabularNums,
          numericElementCount,
          tabularNumericElementCount,
          hasCustomDarkScrollbar,
          detectedWideLightScrollbar,
          hasTopMasterBridge,
          hasBottomMasterBridge,
          topBridgeHeightPx,
          bottomBridgeHeightPx,
          hasCustomContextMenuHint,
        },
        tactileSignals: {
          contextMenuLayers,
          slidersInMenus,
          checkboxCount,
          decisionActionButtons,
          progressScoreBarCount,
          coachmarkSpotlights,
          trafficLightBadges,
          errorTextBlocks,
          aiProseBlocks,
          shortcutHintTexts,
        },
      };
    });

    return {
      viewport: { ...this.viewport },
      elementCount: extracted.elements.length,
      elements: extracted.elements,
      chromePanels: extracted.chromePanels,
      containers: extracted.containers,
      clickables: extracted.clickables,
      textNodes: extracted.textNodes,
      floatingLayers: extracted.floatingLayers,
      workstationMeta: extracted.workstationMeta,
      tactileSignals: extracted.tactileSignals,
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
