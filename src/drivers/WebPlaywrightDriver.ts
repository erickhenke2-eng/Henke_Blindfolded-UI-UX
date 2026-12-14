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
    const extracted = await page.evaluate((): {
      readonly elements: PostSessionElementGeometry[];
      readonly chromePanels: PostSessionChromePanel[];
      readonly containers: PostSessionContainer[];
      readonly clickables: PostSessionClickable[];
      readonly textNodes: PostSessionTextNode[];
      readonly floatingLayers: PostSessionFloatingLayer[];
    } => {
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;

      const toBox = (r: DOMRect): GeometryBox => ({
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100,
      });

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

      // 1. Legacy element list (kept for backwards compatibility)
      const nodes = Array.from(
        document.querySelectorAll('button,a,input,textarea,select,label,h1,h2,h3,p,div,span'),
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
          'header, nav, aside, footer, [role="banner"], [role="navigation"], [role="complementary"], [role="contentinfo"], [role="toolbar"], [data-chrome], .topbar, .navbar, .header, .sidebar, .left-rail, .right-rail, .inspector, .bottom-dock, .dock, .footer, .drawer, div, section',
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
        const explicitRole = (el.getAttribute('data-chrome') ?? '').toLowerCase();
        const isFixedOrSticky =
          cs.position === 'fixed' || cs.position === 'sticky';
        const isSemanticChrome =
          tag === 'header' ||
          tag === 'nav' ||
          tag === 'aside' ||
          tag === 'footer' ||
          explicitRole.length > 0 ||
          /\b(topbar|navbar|sidebar|inspector|bottom-dock|dock|drawer|rail|chrome)\b/.test(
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

      // 6. Visible textNodes
      const textNodes: PostSessionTextNode[] = [];
      const textCandidates = Array.from(
        document.querySelectorAll(
          'button, a, label, h1, h2, h3, h4, h5, h6, p, span, li, td, th, [role="tab"], [role="menuitem"], div',
        ),
      );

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

      return {
        elements,
        chromePanels,
        containers,
        clickables,
        textNodes,
        floatingLayers,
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
