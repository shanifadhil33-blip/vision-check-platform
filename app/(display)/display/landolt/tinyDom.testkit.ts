/**
 * The smallest DOM that the real react-dom client runs on, for component tests only. Never imported
 * by app code. It covers what those tests look at: elements, text, attributes, focus, clicks, and a
 * window whose size can change. No layout, no styles, no real event propagation.
 */

type Listener = (event: unknown) => void;

class Emitter {
  readonly listeners: { type: string; listener: Listener; capture: boolean }[] = [];
  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    const capture = typeof options === "boolean" ? options : (options?.capture ?? false);
    this.listeners.push({ type, listener, capture });
  }
  removeEventListener(type: string, listener: Listener): void {
    const at = this.listeners.findIndex((l) => l.type === type && l.listener === listener);
    if (at >= 0) {
      this.listeners.splice(at, 1);
    }
  }
  emit(type: string, event: unknown = { type }): void {
    for (const capture of [true, false]) {
      for (const l of [...this.listeners]) {
        if (l.type === type && l.capture === capture) {
          l.listener(event);
        }
      }
    }
  }
}

export class TinyNode extends Emitter {
  parentNode: TinyNode | null = null;
  childNodes: TinyNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, unknown> = { setProperty: () => undefined };
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeValue: string | null = null;

  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    readonly ownerDocument: TinyNode | null,
  ) {
    super();
  }
  get tagName(): string {
    return this.nodeName;
  }
  get firstChild(): TinyNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): TinyNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): TinyNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? "") : this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(text: string) {
    this.childNodes = [];
    if (text !== "") {
      const node = new TinyNode(3, "#text", this.ownerDocument);
      node.nodeValue = text;
      this.appendChild(node);
    }
  }
  appendChild(node: TinyNode): TinyNode {
    return this.insertBefore(node, null);
  }
  insertBefore(node: TinyNode, before: TinyNode | null): TinyNode {
    node.parentNode?.removeChild(node);
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node: TinyNode): TinyNode {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    return node;
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  contains(other: TinyNode | null): boolean {
    return other !== null && (other === this || this.contains(other.parentNode));
  }
  /** Like the browser: only a control, a link or something with a tabindex takes the focus. */
  focus(): void {
    const canFocus =
      ["BUTTON", "INPUT", "A"].includes(this.nodeName) || this.attributes.has("tabindex");
    if (canFocus && !this.attributes.has("disabled")) {
      (this.ownerDocument as unknown as { activeElement: TinyNode }).activeElement = this;
    }
  }
  scrollIntoView(): void {}
  /** React asks for the other radios of a group; the tests never need them. */
  querySelectorAll(): TinyNode[] {
    return [];
  }

  all(tagName?: string): TinyNode[] {
    const found = this.childNodes.flatMap((node) => [node, ...node.all()]);
    const elements = found.filter((node) => node.nodeType === 1);
    return tagName === undefined ? elements : elements.filter((n) => n.nodeName === tagName.toUpperCase());
  }
}

export type TinyPage = {
  root: TinyNode;
  storage: Map<string, string>;
  /** What has the focus, or null when nothing on the page has it. */
  focused: () => TinyNode | null;
  /** The button with exactly this text. */
  button: (text: string) => TinyNode;
  /** A mouse click: a disabled button gets no click, as in the browser. */
  click: (node: TinyNode) => void;
  /** Browser zoom: 1 is 100%. The window's inner width and the pixel ratio follow, the outer width stays. */
  setZoom: (zoom: number) => void;
};

export function installTinyDom(): TinyPage {
  const document = new TinyNode(9, "#document", null) as TinyNode & Record<string, unknown>;
  const element = (name: string): TinyNode => new TinyNode(1, name.toUpperCase(), document);
  const body = element("body");
  const root = element("div");
  body.appendChild(root);
  const storage = new Map<string, string>();
  const window = new Emitter() as Emitter & Record<string, unknown>;
  const media = new Emitter() as Emitter & Record<string, unknown>;
  Object.assign(document, {
    body,
    activeElement: body,
    defaultView: window,
    visibilityState: "visible",
    createElement: element,
    createElementNS: (_ns: string, name: string) => element(name),
    createTextNode: (text: string) => {
      const node = new TinyNode(3, "#text", document);
      node.nodeValue = text;
      return node;
    },
  });
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  };
  Object.assign(window, {
    document,
    localStorage,
    location: { search: "", pathname: "/", origin: "https://vision.example" },
    history: { state: null, replaceState: () => undefined, pushState: () => undefined },
    HTMLIFrameElement: class {},
    outerWidth: 1280,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    screen: { width: 1280, height: 800 },
    matchMedia: () => Object.assign(media, { matches: false }),
  });
  const g = globalThis as Record<string, unknown>;
  Object.assign(g, {
    window,
    document,
    localStorage,
    sessionStorage: localStorage,
    HTMLElement: TinyNode,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  return {
    root,
    storage,
    focused: () => {
      const active = document.activeElement as TinyNode;
      return root.contains(active) && active !== root ? active : null;
    },
    button: (text) => {
      const found = root.all("button").filter((node) => node.textContent === text);
      if (found.length !== 1) {
        throw new Error(`${String(found.length)} buttons "${text}" in: ${root.textContent}`);
      }
      return found[0]!;
    },
    click: (node) => {
      if (node.hasAttribute("disabled")) {
        return;
      }
      root.emit("click", {
        type: "click",
        target: node,
        bubbles: true,
        button: 0,
        timeStamp: Date.now(),
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      });
    },
    setZoom: (zoom) => {
      Object.assign(window, {
        innerWidth: Math.round(1280 / zoom),
        innerHeight: Math.round(800 / zoom),
        devicePixelRatio: zoom,
      });
      window.emit("resize");
    },
  };
}
