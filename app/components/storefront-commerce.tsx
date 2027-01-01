"use client";
import { scrollToSection } from "../../lib/section-scroll";
/* eslint-disable @next/next/no-img-element -- catalog and uploaded photographs keep their original URLs */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type PointerEvent } from "react";
import { productDimensionFields, sortByName, availableVariants, productImages, emptyAromaProfile, candleShapes, cartKey, money, productShape, type Product, type Scent, type Variant, type CandleColor, type CandleShape, type CandleForm, type StorefrontData } from "@/lib/catalog";
import { atelierColors, atelierColorHex, recipeFormName, copyRecipe, isRecipe as validRecipe, recipeKey, recipeSummary, type Recipe } from "@/lib/atelier";
import { Modal } from "./modal";
import { CatalogFilter } from "./catalog-filter";
import { CatalogFilterDock } from "./catalog-filter-dock";
import { CatalogPhotoGallery } from "./catalog-photo-gallery";
import { CandlePreview } from "./candle-preview";
import { FormMiniature } from "./form-miniature";
import { isLegacyFormPlaceholder } from "@/lib/form-portraits";
import { ScentPortrait } from "./scent-portrait";
import { ArrowIcon, CheckIcon } from "./ui-icon";
import { PhotoCarousel, type PhotoCarouselHandle } from "./photo-carousel";
import { photoUrl } from "../../lib/photo-url";
import { useProductSwipe } from "../../lib/use-product-swipe";
import { OrderMessengers } from "./order-messengers";
import { flushMessengerHandoffs } from "../../lib/messenger-handoff";
import { consentChoice, type ConsentChoice } from "../../lib/legal";
import { OrderConsent } from "./order-consent";
import { productPath } from "../../lib/seo";
import { useProductNavigation } from "../../lib/use-product-navigation";

const STORAGE_KEY = "tixo.atelier.cart.v1";
const REQUEST_KEY = "tixo.atelier.request.v1";
const RECEIPT_KEY = "tixo.atelier.receipt.v1";
type CandleVisualData = { twoTone?: boolean; accentColor?: string; accentColorName?: string; colorName?: string; silhouette?: string | null; shape?: CandleShape | null; color?: string };
type StandardLine = CandleVisualData & { key: string; productId: number; variantId: number | null; scentId: number; colorId: number; accentColorId?: number | null; quantity: number; name: string; scentName: string; colorName: string; image: string | null; price: number };
type CustomLine = CandleVisualData & { scentName?: string; formName?: string; key: string; customRecipe: Recipe; quantity: number };
type Line = StandardLine | CustomLine;
type DisplayLine = CandleVisualData & { formName?: string; key: string; name: string; scentName: string; quantity: number; image: string | null; price: number | null; available: number; customRecipe?: Recipe };
type OrderPayload = { privacyConsent?: ConsentChoice; requestKey: string; customerName: string; phone: string; address: string; delivery: string; comment: string; items: ({ productId: number; variantId: number | null; scentId: number; colorId: number; accentColorId?: number | null; quantity: number } | { customRecipe: Recipe; quantity: number })[] };
type Receipt = { requestKey?: string; orderNumber: string; total: number; quotePending: boolean; message?: string };
type CandleSelection = { productId: number; scentId?: number; colorId?: number };
type Selection = CandleSelection & { catalog: CandleSelection[] };
type Shop = {
  consentVersion: string; consentAccepted: boolean; setConsentAccepted: (value: boolean) => void; consentError: string; loadConsent: () => Promise<void>;
  forms: CandleForm[]; formsLoading: boolean; formsError: string; loadForms: () => Promise<void>;
  products: Product[]; scents: Scent[]; colors: CandleColor[]; loading: boolean; catalogError: string; loadCatalog: () => Promise<void>;
  activeScent: number | null; setActiveScent: (id: number | null) => void; selectedScent?: Scent;
  cart: Line[]; items: DisplayLine[]; count: number; total: number; hasCustom: boolean; locked: boolean;
  addProduct: (product: Product, scent: Scent, color: CandleColor, quantity?: number) => boolean; addCustom: (recipe: Recipe) => boolean;
  changeQuantity: (key: string, delta: number) => void; remove: (key: string) => void;
  cartOpen: boolean; setCartOpen: (open: boolean) => void; detail: Selection | null; openProduct: (productId: number, scentId?: number, colorId?: number, catalog?: CandleSelection[]) => void; closeProduct: () => void; moveProduct: (offset: number) => void;
  submitOrder: (event: FormEvent<HTMLFormElement>) => void; retryOrder: () => void; pending: OrderPayload | null; submitting: boolean; orderError: string; receipt: Receipt | null;
  toast: string; dismissToast: () => void;
};
const ShoppingContext = createContext<Shop | null>(null);
export function useShopping() { const value = useContext(ShoppingContext); if (!value) throw new Error("ShoppingProvider is required"); return value; }
const isCustom = (line: Line): line is CustomLine => "customRecipe" in line;
const positiveInteger = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
function restoreCart(value: unknown): Line[] {
  if (!Array.isArray(value)) return [];
  const lines = new Map<string, Line>();
  for (const raw of value.slice(0, 100)) {
    if (!raw || typeof raw !== "object" || !positiveInteger(raw.quantity) || raw.quantity > 99) continue;
    if (validRecipe(raw.customRecipe)) {
      const recipe = copyRecipe(raw.customRecipe); const key = `custom:${recipeKey(recipe)}`;
      lines.set(key, { key, customRecipe: recipe, quantity: raw.quantity,
        scentName: typeof raw.scentName === "string" ? raw.scentName.slice(0,120) : undefined,
        formName: typeof raw.formName === "string" ? raw.formName.slice(0,160) : undefined,
        silhouette: typeof raw.silhouette === "string" ? raw.silhouette : null,
        shape: typeof raw.shape === "string" && Object.hasOwn(candleShapes, raw.shape) ? raw.shape : null,
        twoTone: raw.twoTone === true, accentColor: typeof raw.accentColor === "string" ? raw.accentColor : undefined, accentColorName: typeof raw.accentColorName === "string" ? raw.accentColorName : undefined, colorName: typeof raw.colorName === "string" ? raw.colorName : undefined,
        color: recipe.colorId ? (typeof raw.color === "string" ? raw.color : undefined) : atelierColorHex[recipe.color] });
    } else if (positiveInteger(raw.productId) && positiveInteger(raw.scentId) && (raw.variantId === null || positiveInteger(raw.variantId)) && typeof raw.name === "string" && typeof raw.scentName === "string" && typeof raw.price === "number" && raw.price >= 0 && Number.isFinite(raw.price)) {
      const key = cartKey(raw.productId, raw.variantId, raw.scentId, raw.colorId, raw.accentColorId);
      lines.set(key, { accentColorId: positiveInteger(raw.accentColorId) ? raw.accentColorId : null, twoTone: raw.twoTone === true, accentColor: typeof raw.accentColor === "string" ? raw.accentColor : undefined, accentColorName: typeof raw.accentColorName === "string" ? raw.accentColorName : undefined, silhouette: typeof raw.silhouette === "string" ? raw.silhouette : null, shape: typeof raw.shape === "string" && Object.hasOwn(candleShapes, raw.shape) ? raw.shape : null, color: typeof raw.color === "string" ? raw.color : undefined, key, productId: raw.productId, variantId: raw.variantId, scentId: raw.scentId, colorId: positiveInteger(raw.colorId) ? raw.colorId : 0, colorName: typeof raw.colorName === "string" ? raw.colorName : "Выберите цвет заново", quantity: raw.quantity, name: raw.name.slice(0, 160), scentName: raw.scentName.slice(0, 120), image: typeof raw.image === "string" ? raw.image : null, price: raw.price });
    }
  }
  return [...lines.values()];
}
function restoreRequest(value: unknown): OrderPayload | null {
  if (!value || typeof value !== "object") return null;
  const data = value as OrderPayload;
  if (typeof data.requestKey !== "string" || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(data.requestKey)) return null;
  if (![data.customerName, data.phone, data.address, data.delivery, data.comment].every(value => typeof value === "string") || !Array.isArray(data.items) || !data.items.length || data.items.length > 100) return null;
  if (!data.items.every(item => item && positiveInteger(item.quantity) && item.quantity <= 99 && ("customRecipe" in item ? validRecipe(item.customRecipe) : positiveInteger(item.productId) && positiveInteger(item.scentId) && (item.variantId === null || positiveInteger(item.variantId))))) return null;
  return { privacyConsent: consentChoice(data.privacyConsent), requestKey: data.requestKey, customerName: data.customerName, phone: data.phone, address: data.address, delivery: data.delivery, comment: data.comment, items: data.items };
}
const aromaNames: Record<string, string> = {
  "AMBER WOOD": "Янтарное дерево", "BLACK HONEY": "Чёрный мёд", "BLUE ABSINTHE": "Голубой абсент",
  BOUNTY: "Баунти", CAMPFIRE: "Костёр", "CHERRY WINE": "Вишнёвое вино", CIDER: "Сидр",
  CINNAMON: "Корица", COAL: "Уголь", COTTON: "Хлопок", LEMON: "Лимон",
  "MINT&LAVENDER": "Мята и лаванда", MOJITO: "Мохито", "PALO SANTO": "Пало санто",
  POPCORN: "Попкорн", PUMPKIN: "Тыква", "PURE JASMINE": "Чистый жасмин", RAINWATER: "Дождевая вода",
  "SALTY BUTTER": "Солёное масло", "SPICY GINGER": "Пряный имбирь",
};
function aromaTitle(name?: string) {
  const ru = name && aromaNames[name.trim().toUpperCase()];
  return ru ? `${ru} / ${name}` : name;
}

function storageWrite(key: string, value: unknown) { try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* The cart remains usable when browser storage is unavailable. */ } }
function variantFor(product: Product, scent: Scent, color: CandleColor): Variant | undefined {
  return availableVariants(product).find(variant => variant.scentId === scent.id && variant.colorId === color.id);
}
function matchesCandle(product: Product, scentId: number, colorId: number) {
  return (!product.scentId || product.scentId === scentId) && (!product.colorId || product.colorId === colorId);
}
function stockFor(product: Product, scent: Scent, color: CandleColor) {
  if (!matchesCandle(product, scent.id, color.id)) return 0;
  return product.hasVariants ? variantFor(product, scent, color)?.stock ?? 0 : product.stock;
}
function photograph(product: Product, color?: CandleColor, scent?: Scent) {
  const uploaded = (scent && color && variantFor(product, scent, color)?.image) || productImages(product)[0];
  return { src: uploaded || null, preview: !uploaded };
}
function visualData(product: Product, color?: CandleColor): CandleVisualData {
  return { twoTone: product.form?.twoTone, accentColor: product.accentColor?.hex, accentColorName: product.accentColor?.name, silhouette: product.form?.silhouette, shape: product.form ? product.form.shape : productShape(product), color: color?.hex ?? product.color?.hex };
}
function CandleVisual({ src, label, silhouette, shape, color, twoTone, accentColor }: CandleVisualData & { src?: string | null; label: string }) {
  return src ? <img src={photoUrl(src, 320)} alt={label} width="1254" height="1254" loading="lazy" /> : <div className="candle-silhouette-visual"><CandlePreview silhouette={silhouette} shape={shape} color={color} twoTone={twoTone} accentColor={accentColor} label={`${label} · силуэт формы`} /></div>;
}
function reducedMotion() { return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches; }
const inspection = {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => { if (event.pointerType === "mouse" && !reducedMotion()) event.currentTarget.style.setProperty("--zoom-scale", "1.18"); },
  onPointerMove: (event: PointerEvent<HTMLElement>) => { if (event.pointerType !== "mouse" || reducedMotion()) return; const rect = event.currentTarget.getBoundingClientRect(); event.currentTarget.style.setProperty("--zoom-x", `${Math.max(10, Math.min(90, (event.clientX - rect.left) / rect.width * 100))}%`); event.currentTarget.style.setProperty("--zoom-y", `${Math.max(10, Math.min(90, (event.clientY - rect.top) / rect.height * 100))}%`); },
  onPointerLeave: (event: PointerEvent<HTMLElement>) => { event.currentTarget.style.setProperty("--zoom-scale", "1"); event.currentTarget.style.setProperty("--zoom-x", "50%"); event.currentTarget.style.setProperty("--zoom-y", "50%"); },
};

export function ShoppingProvider({ children, initialData }: { children: ReactNode; initialData?: StorefrontData }) {
  const [consentVersion, setConsentVersion] = useState("");
  const [acceptedConsentVersion, setAcceptedConsentVersion] = useState("");
  const [consentError, setConsentError] = useState("");
  const consentAccepted = Boolean(consentVersion) && acceptedConsentVersion === consentVersion;
  const setConsentAccepted = (accepted: boolean) => setAcceptedConsentVersion(accepted ? consentVersion : "");
  const loadConsent = useCallback(async () => {
    try {
      const response = await fetch("/api/legal", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || typeof data.version !== "string" || !/^[a-f0-9]{64}$/.test(data.version)) throw new Error();
      setConsentVersion(data.version); setConsentError("");
    } catch { setConsentVersion(""); setConsentError("Не удалось загрузить согласие. Попробуйте ещё раз."); }
  }, []);
  const [forms, setForms] = useState<CandleForm[]>(initialData?.forms ?? []); const [formsLoading, setFormsLoading] = useState(!initialData); const [formsError, setFormsError] = useState("");
  const [products, setProducts] = useState<Product[]>(initialData?.products ?? []); const [scents, setScents] = useState<Scent[]>(initialData?.scents ?? []); const [colors, setColors] = useState<CandleColor[]>(initialData?.colors ?? []);
  const [loading, setLoading] = useState(!initialData); const [catalogError, setCatalogError] = useState("");
  const [activeScent, setActiveScent] = useState<number | null>(null); const [cart, setCartState] = useState<Line[]>([]);
  const cartRef = useRef<Line[]>([]); const ready = useRef(false); const [cartOpen, setCartOpenState] = useState(false);
  const { detail, openProduct, closeProduct, moveProduct } = useProductNavigation(products); const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pending, setPendingState] = useState<OrderPayload | null>(null); const pendingRef = useRef<OrderPayload | null>(null);
  const [submitting, setSubmitting] = useState(false); const busy = useRef(false);
  const [orderError, setOrderError] = useState(""); const [receipt, setReceiptState] = useState<Receipt | null>(null);
  const setReceipt = useCallback((next: Receipt | null) => {
    setReceiptState(next);
    try {
      if (next) window.sessionStorage.setItem(RECEIPT_KEY, JSON.stringify({ receipt: next, expires: Date.now() + 24 * 60 * 60 * 1000 }));
      else window.sessionStorage.removeItem(RECEIPT_KEY);
    } catch { /* The confirmation remains available in memory. */ }
  }, []);
  const loadCatalog = useCallback(async () => {
    try {
      const responses = await Promise.all([fetch("/api/products", { cache: "no-store" }), fetch("/api/scents", { cache: "no-store" }), fetch("/api/colors", { cache: "no-store" })]);
      if (responses.some(response => !response.ok)) throw new Error();
      const [items, profiles, palette] = await Promise.all(responses.map(response => response.json()));
      if (!Array.isArray(items) || !Array.isArray(profiles) || !Array.isArray(palette)) throw new Error();
      setProducts(items.filter((product: Product) => product.published)); setScents(sortByName(profiles.filter((scent: Scent) => scent.active))); setColors(sortByName(palette.filter((color: CandleColor) => color.active))); setCatalogError("");
    } catch { setCatalogError("Не удалось загрузить коллекцию. Попробуйте ещё раз."); }
    finally { setLoading(false); }
  }, []);
  const loadForms = useCallback(async () => {
    setFormsLoading(true);
    try {
      const response = await fetch("/api/forms", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error();
      setForms(sortByName(data.filter((form: CandleForm) => form.active))); setFormsError("");
    } catch { setFormsError("Не удалось загрузить формы мастерской."); }
    finally { setFormsLoading(false); }
  }, []);
  const setCart = useCallback((next: Line[]) => { cartRef.current = next; setCartState(next); if (ready.current) storageWrite(STORAGE_KEY, next); }, []);
  const setPending = useCallback((next: OrderPayload | null) => { pendingRef.current = next; setPendingState(next); try {
    if (next) window.sessionStorage.setItem(REQUEST_KEY, JSON.stringify(next));
    else window.sessionStorage.removeItem(REQUEST_KEY);
    window.localStorage.removeItem(REQUEST_KEY);
  } catch { /* Retry remains available in memory. */ } }, []);
  useEffect(() => {
    ready.current = true;
    // Browser storage is unavailable during server rendering; hydrate it once after mount.
    try {
      const restored = restoreCart(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]"));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate browser storage after SSR
      setCart(restored);
      const saved = restoreRequest(JSON.parse(window.sessionStorage.getItem(REQUEST_KEY) ?? window.localStorage.getItem(REQUEST_KEY) ?? "null"));
      if (saved) { setPending(saved); setAcceptedConsentVersion(saved.privacyConsent?.version ?? ""); setCartOpenState(true); }
      else if (!restored.length) {
        const confirmation = JSON.parse(window.sessionStorage.getItem(RECEIPT_KEY) ?? "null");
        if (confirmation?.expires > Date.now() && typeof confirmation.receipt?.orderNumber === "string" && Number.isFinite(confirmation.receipt.total) && typeof confirmation.receipt.message === "string") setReceiptState({ ...confirmation.receipt, message: confirmation.receipt.message.split(/\nИмя: /)[0].trimEnd() });
        else window.sessionStorage.removeItem(RECEIPT_KEY);
      }
    } catch { /* Ignore stale browser storage. */ }
    void loadCatalog(); void loadForms(); void loadConsent();
    return () => clearTimeout(toastTimer.current);
  }, [loadCatalog, loadForms, loadConsent, setCart, setPending]);
  useEffect(() => {
    const retry = () => { void flushMessengerHandoffs(); };
    retry(); window.addEventListener("online", retry); window.addEventListener("focus", retry);
    return () => { window.removeEventListener("online", retry); window.removeEventListener("focus", retry); };
  }, []);
  const notify = (message: string) => { clearTimeout(toastTimer.current); setToast(message); toastTimer.current = setTimeout(() => setToast(""), 4200); };
  const isLocked = () => { if (busy.current || pendingRef.current) { notify("Сначала уточним результат отправки заказа — откройте корзину."); return true; } return false; };
  const items = useMemo<DisplayLine[]>(() => cart.map(line => {
    if (isCustom(line)) {
      const form = line.customRecipe.formId !== undefined ? forms.find(form => form.id === line.customRecipe.formId) : undefined;
      const formName = recipeFormName(line.customRecipe, form?.name ?? line.formName);
      const scent = line.customRecipe.scentId !== undefined ? scents.find(scent => scent.id === line.customRecipe.scentId) : undefined;
      const color = line.customRecipe.colorId ? colors.find(color => color.id === line.customRecipe.colorId) : undefined;
      const accent = line.customRecipe.accentColorId ? colors.find(color => color.id === line.customRecipe.accentColorId) : undefined;
      const paletteReady = (line.customRecipe.colorId === undefined || !!color?.active) && (line.customRecipe.accentColorId === undefined || !!accent?.active) && Boolean(form?.twoTone) === Boolean(line.customRecipe.accentColorId);
      const colorName = color?.name ?? line.colorName ?? atelierColors[line.customRecipe.color];
      const accentColorName = accent?.name ?? line.accentColorName;
      return { key: line.key, name: "Моя свеча ТИХО", twoTone: form?.twoTone ?? line.twoTone, accentColor: accent?.hex ?? line.accentColor, accentColorName, colorName, formName, silhouette: form ? form.silhouette : line.silhouette, shape: form ? form.shape : line.shape,
        color: color?.hex ?? line.color ?? atelierColorHex[line.customRecipe.color], scentName: recipeSummary(line.customRecipe, formName, scent?.name ?? line.scentName, colorName, accentColorName), quantity: line.quantity, image: null, price: null,
        available: paletteReady && (line.customRecipe.formId === undefined || (!formsLoading && !formsError && form?.active)) && (line.customRecipe.scentId === undefined || (!loading && !catalogError && scent?.active)) ? 99 : 0, customRecipe: line.customRecipe };
    }
    const product = products.find(product => product.id === line.productId); const scent = scents.find(scent => scent.id === line.scentId); const color = colors.find(color => color.id === line.colorId);
    const variant = product?.variants.find(variant => variant.id === line.variantId);
    const compatible = product && scent && color && matchesCandle(product, scent.id, color.id) && (product.accentColorId ?? null) === (line.accentColorId ?? null) && (product.hasVariants ? variant?.active && variant.scent.active && variant.color.active && variant.scentId === scent.id && variant.colorId === color.id : line.variantId === null);
    const stock = compatible ? product.hasVariants ? variant?.stock ?? 0 : product.stock : 0;
    const otherQuantity = cart.reduce((sum, other) => sum + (!isCustom(other) && other.key !== line.key && other.productId === line.productId && other.variantId === line.variantId ? other.quantity : 0), 0);
    return { ...(product ? visualData(product, color) : { silhouette: line.silhouette, shape: line.shape, color: line.color, twoTone: line.twoTone, accentColor: line.accentColor }), key: line.key, name: product?.name ?? line.name, scentName: `${aromaTitle(scent?.name ?? line.scentName)} · ${color?.name ?? line.colorName}${(product?.accentColor?.name ?? line.accentColorName) ? ` / ${product?.accentColor?.name ?? line.accentColorName}` : ""}`, quantity: line.quantity, image: product ? photograph(product, color, scent).src : line.image, price: product?.price ?? line.price, available: Math.max(0, stock - otherQuantity) };
  }), [cart, products, scents, colors, forms, formsLoading, formsError, loading, catalogError]);
  const addProduct = (product: Product, scent: Scent, color: CandleColor, quantity = 1) => {
    if (isLocked()) return false;
    const live = products.find(item => item.id === product.id); const active = scents.find(item => item.id === scent.id);
    if (!live || !active || !colors.some(c => c.id === color.id) || !positiveInteger(quantity) || quantity > 99) return false;
    const variant = variantFor(live, active, color); const key = cartKey(live.id, variant?.id ?? null, active.id, color.id, live.accentColorId);
    const inCart = cartRef.current.reduce((sum, line) => sum + (!isCustom(line) && line.productId === live.id && line.variantId === (variant?.id ?? null) ? line.quantity : 0), 0);
    const prior = cartRef.current.find(line => line.key === key); const nextQuantity = (prior?.quantity ?? 0) + quantity;
    if (inCart + quantity > stockFor(live, active, color) || nextQuantity > 99) { notify("В корзине уже всё доступное количество этой формы."); return false; }
    const line: StandardLine = { ...visualData(live, color), accentColorId: live.accentColorId, key, productId: live.id, variantId: variant?.id ?? null, scentId: active.id, colorId: color.id, colorName: color.name, quantity: nextQuantity, name: live.name, scentName: active.name, image: photograph(live, color, active).src, price: live.price };
    setCart([...cartRef.current.filter(item => item.key !== key), line]); setReceipt(null); setOrderError(""); notify(`${live.name} · ${color.name} · ${active.name} — в корзине`); return true;
  };
  const addCustom = (recipe: Recipe) => {
    if (isLocked() || !validRecipe(recipe)) return false;
    const form = recipe.formId !== undefined ? forms.find(form => form.id === recipe.formId) : undefined;
    if (recipe.formId !== undefined && (formsLoading || formsError || !form?.active)) { notify("Выберите доступную форму в мастерской."); return false; }
    const scent = recipe.scentId !== undefined ? scents.find(scent => scent.id === recipe.scentId) : undefined;
    if (recipe.scentId !== undefined && (loading || catalogError || !scent?.active)) { notify("Выберите доступный аромат в мастерской."); return false; }
    const color = recipe.colorId ? colors.find(color => color.id === recipe.colorId) : undefined;
    const accent = recipe.accentColorId ? colors.find(color => color.id === recipe.accentColorId) : undefined;
    if ((recipe.colorId && !color?.active) || (recipe.accentColorId && !accent?.active) || Boolean(form?.twoTone) !== Boolean(recipe.accentColorId)) { notify("Выберите доступные цвета для этой формы."); return false; }
    const snapshot = copyRecipe(recipe);
    const key = `custom:${recipeKey(snapshot)}`; const quantity = (cartRef.current.find(line => line.key === key)?.quantity ?? 0) + 1;
    if (quantity > 99) { notify("В заказе может быть не более 99 свечей одной композиции."); return false; }
    setCart([...cartRef.current.filter(line => line.key !== key), { key, customRecipe: snapshot, quantity, scentName: scent?.name, formName: form?.name, silhouette: form?.silhouette, shape: form?.shape, twoTone: form?.twoTone, color: color?.hex ?? atelierColorHex[recipe.color], colorName: color?.name ?? atelierColors[recipe.color], accentColor: accent?.hex, accentColorName: accent?.name }]); setReceipt(null); setOrderError(""); notify("Ваша авторская свеча — в корзине."); return true;
  };
  const remove = (key: string) => { if (!isLocked()) { setCart(cartRef.current.filter(line => line.key !== key)); setOrderError(""); } };
  const changeQuantity = (key: string, delta: number) => {
    if (isLocked()) return;
    const line = cartRef.current.find(item => item.key === key); const display = items.find(item => item.key === key); if (!line || !display) return;
    const quantity = line.quantity + delta;
    if (quantity < 1) { remove(key); return; }
    if (quantity > Math.min(99, display.available) && delta > 0) { notify("Больше свечей этого варианта сейчас нет в наличии."); return; }
    setCart(cartRef.current.map(item => item.key === key ? { ...item, quantity } : item)); setOrderError("");
  };
  const sendOrder = async (payload: OrderPayload) => {
    if (busy.current) return;
    if (!consentChoice(payload.privacyConsent) || payload.privacyConsent?.version !== consentVersion) { setOrderError("Подтвердите согласие на обработку персональных данных."); return; }
    busy.current = true; setSubmitting(true); setOrderError(""); setPending(payload);
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === "CONSENT_UPDATED") {
          setAcceptedConsentVersion(""); setConsentVersion(""); await loadConsent();
          setOrderError(data.error || "Текст согласия обновился. Подтвердите его ещё раз."); return;
        }
        if (response.status >= 400 && response.status < 500) { setPending(null); setAcceptedConsentVersion(""); setOrderError(data.error || "Проверьте данные заказа."); if (response.status === 409) await Promise.all([loadCatalog(), loadForms()]); }
        else setOrderError("Не удалось получить подтверждение. Повторите отправку: номер запроса сохранён, второй заказ не создастся.");
        return;
      }
      if (typeof data.orderNumber !== "string" || typeof data.total !== "number") throw new Error("Unknown order result");
      setReceipt({ requestKey: payload.requestKey, orderNumber: data.orderNumber, total: data.total, quotePending: Boolean(data.quotePending) || payload.items.some(item => "customRecipe" in item), message: typeof data.message === "string" ? data.message : undefined });
      setCart([]); setPending(null); setAcceptedConsentVersion(""); await loadCatalog();
    } catch { setOrderError("Связь прервалась. Повторите отправку: номер запроса сохранён, второй заказ не создастся."); }
    finally { clearTimeout(timeout); busy.current = false; setSubmitting(false); }
  };
  const submitOrder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (busy.current) return;
    if (!consentAccepted) { setOrderError("Подтвердите согласие на обработку персональных данных."); return; }
    if (pendingRef.current) { void sendOrder({ ...pendingRef.current, privacyConsent: { accepted: true, version: consentVersion } }); return; }
    if (!cartRef.current.length || loading || catalogError || items.some(item => item.quantity > item.available)) return;
    const form = new FormData(event.currentTarget);
    const payload: OrderPayload = { privacyConsent: { accepted: true, version: consentVersion }, requestKey: crypto.randomUUID(), customerName: String(form.get("name") ?? ""), phone: String(form.get("phone") ?? ""), address: String(form.get("address") ?? ""), delivery: String(form.get("delivery") ?? ""), comment: String(form.get("comment") ?? ""), items: cartRef.current.map(line => isCustom(line) ? { customRecipe: { ...line.customRecipe }, quantity: line.quantity } : { productId: line.productId, variantId: line.variantId, scentId: line.scentId, colorId: line.colorId, ...(line.accentColorId ? { accentColorId: line.accentColorId } : {}), quantity: line.quantity }) };
    void sendOrder(payload);
  };
  const setCartOpen = (open: boolean) => { if (!open && busy.current) return; setCartOpenState(open); if (open) closeProduct(); else if (!pendingRef.current) setAcceptedConsentVersion(""); };
  const value: Shop = { consentVersion, consentAccepted, setConsentAccepted, consentError, loadConsent, forms, formsLoading, formsError, loadForms, products, scents, colors, loading, catalogError, loadCatalog, activeScent, setActiveScent, selectedScent: scents.find(scent => scent.id === activeScent), cart, items, count: cart.reduce((sum, line) => sum + line.quantity, 0), total: items.reduce((sum, line) => sum + (line.price ?? 0) * line.quantity, 0), hasCustom: items.some(item => item.customRecipe), locked: submitting || Boolean(pending), addProduct, addCustom, changeQuantity, remove, cartOpen, setCartOpen, detail, openProduct, closeProduct, moveProduct, submitOrder, retryOrder: () => { if (pendingRef.current && consentAccepted) void sendOrder({ ...pendingRef.current, privacyConsent: { accepted: true, version: consentVersion } }); }, pending, submitting, orderError, receipt, toast, dismissToast: () => setToast("") };
  return <ShoppingContext.Provider value={value}>{children}</ShoppingContext.Provider>;
}

export function CartTrigger() {
  const { count, setCartOpen } = useShopping();
  return <button className="cart-trigger" type="button" aria-haspopup="dialog" aria-label={`Открыть корзину, товаров: ${count}`} onClick={() => setCartOpen(true)}><span>Корзина</span><span className="cart-count">({String(count).padStart(2, "0")})</span><svg aria-hidden="true" viewBox="0 0 24 26" fill="none"><path d="M5 8h14l1 15H4L5 8Z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></svg></button>;
}

const scentChapters = [
  { key: "top", label: "Начало", title: "ПЕРВОЕ ВПЕЧАТЛЕНИЕ" },
  { key: "heart", label: "Сердце", title: "ХАРАКТЕР КОМПОЗИЦИИ" },
  { key: "base", label: "Шлейф", title: "ПОСЛЕВКУСИЕ" },
] as const;

export function ScentDiscovery({ number = "02" }: { number?: string }) {
  const shop = useShopping();
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [chapterSelection, setChapterSelection] = useState({ scentId: 0, note: 0 });
  const choices = shop.scents;
  const choice = choices.find(scent => scent.id === (previewId ?? shop.activeScent)) ?? choices[0];
  const index = choices.findIndex(scent => scent.id === choice?.id);
  const note = chapterSelection.scentId === choice?.id ? chapterSelection.note : 0;
  const chapter = scentChapters[note];
  const stage = (choice?.profile ?? emptyAromaProfile())[chapter.key];
  // Browsing portraits must not resize the catalog above this section on phones.
  const choose = (scent: Scent) => setPreviewId(scent.id);
  const move = (offset: number) => { const next = choices[(index + offset + choices.length) % choices.length]; if (next) choose(next); };
  return <section className="scent-discovery pad" id="aromas" aria-labelledby="scent-discovery-title">
    <div className="scent-discovery-heading"><p className="eyebrow">{number} / ИСКУССТВО АРОМАТА</p><h2 id="scent-discovery-title">Форма притягивает взгляд<br /><span>Аромат остаётся в памяти</span></h2><p>Начните с ощущения. Выберите аромат для своего вечера.</p></div>
    {shop.loading ? <p role="status" className="scent-discovery-message">Открываем библиотеку ароматов…</p> : shop.catalogError ? <div role="alert" className="scent-discovery-message">Не удалось загрузить ароматы.<button type="button" className="text-link" onClick={() => void shop.loadCatalog()}>Попробовать снова <ArrowIcon /></button></div> : !choice ? <p className="scent-discovery-message">Мастерская готовит новую коллекцию ароматов.</p> : <div className="scent-discovery-layout">
      <div className="scent-portrait" {...inspection}><ScentPortrait src={choice.image} name={aromaTitle(choice.name) ?? choice.name} counter={`${String(index + 1).padStart(2,"0")} / ${String(choices.length).padStart(2,"0")}`} description={choice.description} chapterLabel={`0${note + 1} / ${chapter.label}`} chapterDescription={stage.description} /><div className="scent-portrait-navigation-shell"><div className="scent-portrait-navigation"><button type="button" aria-label="Предыдущий аромат" disabled={choices.length < 2} onClick={() => move(-1)}><ArrowIcon direction="left" /></button><button type="button" aria-label="Следующий аромат" disabled={choices.length < 2} onClick={() => move(1)}><ArrowIcon direction="right" /></button></div></div></div>
      <div className="scent-library"><div className="scent-library-top"><span className="eyebrow">НАЙДИТЕ СВОЁ ЗВУЧАНИЕ</span><span>{choices.length} ароматов</span></div><div className="scent-name-list" role="group" aria-label="Библиотека ароматов">{choices.map((scent,i) => <button type="button" key={scent.id} aria-pressed={choice.id === scent.id} aria-label={`Познакомиться с ароматом ${scent.name}`} onClick={() => choose(scent)}><span>{String(i + 1).padStart(2,"0")}</span><span className="scent-name-label">{aromaTitle(scent.name)}</span><i aria-hidden="true"><ArrowIcon /></i></button>)}</div><ScentChapters key={choice.id} scent={choice} note={note} onSelect={note => setChapterSelection({ scentId: choice.id, note })} /><button type="button" className="button button-light" onClick={() => { shop.setActiveScent(choice.id); scrollToSection("collection", reducedMotion() ? "instant" : "smooth"); }}>Свечи с этим ароматом <span aria-hidden="true"><ArrowIcon /></span></button></div>
    </div>}
  </section>;
}

function CatalogPurchase({ product, scent, color, ready, onChoose }: { product: Product; scent: Scent; color: CandleColor; ready: boolean; onChoose: () => void }) {
  const shop = useShopping();
  const variants = availableVariants(product).filter(variant => variant.colorId === color.id);
  const variant = variantFor(product, scent, color);
  const key = cartKey(product.id, variant?.id ?? null, scent.id, color.id, product.accentColorId);
  const quantity = shop.cart.find(line => line.key === key)?.quantity ?? 0;
  // Legacy unconfigured candles share a stock pool across colours and scents.
  const inCart = shop.cart.reduce((sum, line) => sum + (!isCustom(line) && line.productId === product.id && line.variantId === (variant?.id ?? null) ? line.quantity : 0), 0);
  const stock = ready ? stockFor(product, scent, color) : product.hasVariants ? variants.reduce((sum, item) => sum + item.stock, 0) : product.stock;
  const label = `${product.name}, ${color.name}, ${scent.name}`;
  return <div className="catalog-purchase">
    <span className="catalog-stock" data-unavailable={stock <= 0}>{stock > 0 ? `В наличии: ${stock} шт` : "Нет в наличии"}</span>
    {ready ? <div className="catalog-quantity" role="group" aria-label={`Количество в корзине: ${label}`}>
      <button className="catalog-minus" type="button" disabled={shop.locked || quantity === 0} aria-label={`Уменьшить в корзине: ${label}`} onClick={() => shop.changeQuantity(key, -1)}>−</button>
      <output aria-live="polite" aria-label={`В корзине: ${label}`}>{quantity}</output>
      <button className="quick-add" type="button" disabled={shop.locked || inCart >= stock || quantity >= 99} aria-label={`Добавить в корзину: ${label}`} onClick={() => shop.addProduct(product, scent, color)}>+</button>
    </div> : <button className="quick-add choose-variant" type="button" disabled={shop.locked || stock <= 0} aria-label={`Выбрать аромат: ${product.name}, ${color.name}`} onClick={onChoose}>Выбрать</button>}
  </div>;
}

export function Catalog({ number = "01" }: { number?: string }) {
  const shop = useShopping();
  const [colorId, setColorId] = useState<number | null>(null);
  const [formId, setFormId] = useState<number | null>(null);
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const palette = shop.colors.find(color => color.id === colorId);
  const selectedForm = shop.forms.find(form => form.id === formId);
  const filterForms = shop.forms.filter(form => !isLegacyFormPlaceholder(form) || shop.products.some(product => product.formId === form.id));
  const choose = (kind: string, action: () => void) => {
    const trigger = document.getElementById(`filter-${kind}`);
    const docked = trigger?.closest(".catalog-filter-bar.is-floating");
    const catalog = trigger?.closest("#collection"), slot = trigger?.closest(".catalog-filter-slot");
    const anchor = document.querySelector('[data-section-anchor="collection"]');
    // A shorter filtered list should show its results, not leave the visitor in the next section.
    const resultsTop = docked && catalog && slot && anchor ? anchor.getBoundingClientRect().top + window.scrollY + slot.getBoundingClientRect().top - catalog.getBoundingClientRect().top - 16 : null;
    action(); setOpenFilter(null); trigger?.focus({ preventScroll: true });
    if (resultsTop !== null) window.requestAnimationFrame(() => window.scrollTo({ top: Math.max(0, resultsTop), behavior: "instant" }));
  };
  const reset = () => choose("color", () => { setColorId(null); setFormId(null); shop.setActiveScent(null); });
  const cards = shop.products.flatMap(product => shop.colors.flatMap(color => {
    if (formId !== null && product.formId !== formId) return [];
    if ((colorId !== null && color.id !== colorId && product.accentColorId !== colorId) || (product.colorId && product.colorId !== color.id)) return [];
    const candidates = product.hasVariants
      ? availableVariants(product).filter(v => v.colorId === color.id).map(v => v.scent)
      : shop.scents.filter(scent => !product.scentId || scent.id === product.scentId);
    const scent = shop.activeScent === null ? candidates[0] : candidates.find(s => s.id === shop.activeScent);
    if (!scent) return [];
    // Остаток — так же, как в CatalogPurchase: с выбранным ароматом — по варианту, иначе по всем ароматам цвета
    const ready = shop.activeScent !== null || !!product.scentId;
    const stock = ready ? stockFor(product, scent, color)
      : product.hasVariants ? availableVariants(product).filter(v => v.colorId === color.id).reduce((sum, v) => sum + v.stock, 0) : product.stock;
    return [{ product, color, scent, photo: photograph(product, color, scent), soldOut: stock <= 0 }];
  }))
    // Распроданное — в конец каталога; внутри групп порядок прежний (sort устойчивая)
    .sort((a, b) => Number(a.soldOut) - Number(b.soldOut));
  const catalog = cards.map(({ product, color }) => ({ productId: product.id, scentId: product.scentId ?? shop.activeScent ?? undefined, colorId: color.id }));
  return <section className="collection pad" id="collection" aria-labelledby="collection-title">
    <div className="section-heading"><div><p className="eyebrow">{number} / КОЛЛЕКЦИЯ</p><h2 id="collection-title">У тишины<br />ваша форма</h2></div><p className="section-description">Любимый цвет. Любимый аромат.<br />Сочетание выбираете вы.</p></div>
    <CatalogFilterDock open={openFilter !== null} onLeave={() => setOpenFilter(null)}>
      <div className="catalog-dropdowns">
        <CatalogFilter id="color" label="Цвет" value={palette?.name ?? "Все цвета"} preview={palette && <i className="filter-selected-color" style={{ background: palette.hex }} />} open={openFilter === "color"} onToggle={() => setOpenFilter(openFilter === "color" ? null : "color")} onClose={() => setOpenFilter(null)}>
          <div className="filter-option-list filter-color-palette"><button type="button" data-selected={colorId === null} aria-pressed={colorId === null} onClick={() => choose("color", () => setColorId(null))}><span className="filter-option-visual"><i className="all-color-swatch" /></span><span className="filter-option-name">Все цвета</span><span className="filter-option-check">{colorId === null && <CheckIcon />}</span></button>{shop.colors.map(color => <button type="button" key={color.id} aria-label={`Цвет: ${color.name}`} aria-pressed={colorId === color.id} data-selected={colorId === color.id} onClick={() => choose("color", () => setColorId(color.id))}><span className="filter-option-visual"><i style={{ background: color.hex }} /></span><span className="filter-option-name">{color.name}</span><span className="filter-option-check">{colorId === color.id && <CheckIcon />}</span></button>)}</div>
        </CatalogFilter>
        <CatalogFilter id="scent" label="Аромат" value={shop.selectedScent?.name ?? "Все ароматы"} open={openFilter === "scent"} onToggle={() => setOpenFilter(openFilter === "scent" ? null : "scent")} onClose={() => setOpenFilter(null)}>
          <div className="filter-option-list filter-aroma-list"><button type="button" data-selected={shop.activeScent === null} aria-pressed={shop.activeScent === null} onClick={() => choose("scent", () => shop.setActiveScent(null))}><span className="filter-option-visual filter-option-all" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M16 27V13m0 6C6 20 4 12 5 6c8 0 12 5 11 13Zm0-5c0-7 5-10 11-10 0 7-4 11-11 10Z" /></svg></span><span className="filter-option-name">Все ароматы</span><span className="filter-option-check">{shop.activeScent === null && <CheckIcon />}</span></button>{shop.scents.map(scent => <button type="button" key={scent.id} data-selected={shop.activeScent === scent.id} aria-pressed={shop.activeScent === scent.id} onClick={() => choose("scent", () => shop.setActiveScent(scent.id))}><span className="filter-option-visual">{scent.image ? <img src={scent.image} alt="" width="72" height="72" loading="lazy" /> : <span className="filter-option-monogram" aria-hidden="true">{scent.name.slice(0, 1)}</span>}</span><span className="filter-option-name">{aromaTitle(scent.name)}</span><span className="filter-option-check">{shop.activeScent === scent.id && <CheckIcon />}</span></button>)}</div>
        </CatalogFilter>
        <CatalogFilter id="form" label="Форма" value={selectedForm?.name ?? "Все формы"} open={openFilter === "form"} onToggle={() => setOpenFilter(openFilter === "form" ? null : "form")} onClose={() => setOpenFilter(null)}>
          {shop.formsLoading ? <p role="status" className="filter-notice">Загружаем формы…</p> : shop.formsError ? <div role="alert" className="filter-notice">{shop.formsError}<button type="button" className="text-link" onClick={() => void shop.loadForms()}>Попробовать снова</button></div> : <div className="filter-option-list filter-form-grid"><button type="button" className="filter-all-forms" data-selected={formId === null} aria-pressed={formId === null} onClick={() => choose("form", () => setFormId(null))}><span className="filter-option-visual filter-option-all" aria-hidden="true"><svg viewBox="0 0 32 32"><rect x="4" y="4" width="9" height="9" rx="2" /><rect x="19" y="4" width="9" height="9" rx="2" /><rect x="4" y="19" width="9" height="9" rx="2" /><rect x="19" y="19" width="9" height="9" rx="2" /></svg></span><span className="filter-option-name">Все формы</span><span className="filter-option-check">{formId === null && <CheckIcon />}</span></button>{filterForms.map(form => <button type="button" key={form.id} aria-label={`Форма: ${form.name}`} data-selected={formId === form.id} aria-pressed={formId === form.id} onClick={() => choose("form", () => setFormId(form.id))}><span className="filter-option-visual"><FormMiniature form={form} /></span><span className="filter-option-name filter-form-name">{form.name}</span><span className="filter-option-check">{formId === form.id && <CheckIcon />}</span></button>)}</div>}
        </CatalogFilter>
      </div>
      <div className="catalog-filter-summary"><span className="catalog-note" aria-live="polite">{cards.length} вариантов · ручная работа</span>{(colorId !== null || formId !== null || shop.activeScent !== null) && <button type="button" className="catalog-reset" onClick={reset}>Сбросить фильтры ×</button>}</div>
    </CatalogFilterDock>
    {shop.loading && <p className="catalog-message" role="status">Готовим вашу коллекцию…</p>}
    {shop.catalogError && <div className="catalog-message" role="alert">{shop.catalogError}<button className="text-link" onClick={() => void shop.loadCatalog()}>Попробовать ещё раз <ArrowIcon /></button></div>}
    {!shop.loading && !shop.catalogError && !cards.length && <div className="catalog-message" role="status"><p>В этом сочетании свечей пока нет.</p><button className="text-link" onClick={reset}>Показать всю коллекцию <ArrowIcon /></button></div>}
    <div className="product-grid" id="product-grid">{cards.map(({ product, color, scent, photo, soldOut }, index) => {
      const readyToAdd = shop.activeScent !== null || !!product.scentId;
      const photos = [...new Set([photo.src, ...productImages(product)].filter((src): src is string => !!src))];
      const openProduct = () => shop.openProduct(product.id, product.scentId ?? shop.activeScent ?? undefined, color.id, catalog);
      return <article className={`product-card${soldOut ? " is-sold-out" : ""}`} key={`${product.id}:${color.id}`} data-product-id={product.id} data-color-id={color.id} data-scent-id={shop.activeScent ?? undefined}>
        {soldOut && <span className="sold-out-badge">Распродано</span>}
        {photos.length ? <CatalogPhotoGallery key={JSON.stringify(photos)} photos={photos} label={`${product.name}, ${color.name}`} onOpen={openProduct} inspection={inspection}><span className="image-no">{String(index + 1).padStart(2, "0")} / ТИХО</span></CatalogPhotoGallery> : <button type="button" className="product-image" aria-label={`Подробнее о свече ${product.name}, ${color.name}`} onClick={openProduct} {...inspection}><CandleVisual {...visualData(product, color)} label={`${product.name} · ${color.name}`} /><span className="image-no">{String(index + 1).padStart(2, "0")} / ТИХО</span><span className="image-detail">Выбрать свечу <span aria-hidden="true"><ArrowIcon /></span></span><span className="photo-preview-label">Силуэт формы</span></button>}
        <div className="product-category">{color.name}{product.accentColor ? ` / ${product.accentColor.name}` : ""}{shop.activeScent !== null || product.scentId ? ` · ${aromaTitle(scent.name)}` : " · АРОМАТ НА ВАШ ВЫБОР"}{product.volumeMl != null && <> · <span className="product-volume">{product.volumeMl} мл</span></>}</div><div className="product-title"><h3><a href={productPath(product)} onClick={event => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); openProduct(); }}>{product.name}</a></h3><span>{money(product.price)}</span></div><p className="product-description">{shop.activeScent !== null ? scent.notes.join(" · ") : product.notes || candleShapes[productShape(product)]}</p>
        <CatalogPurchase product={product} scent={scent} color={color} ready={readyToAdd} onChoose={() => shop.openProduct(product.id, undefined, color.id, catalog)} />
      </article>;
    })}</div>
  </section>;
}

function ScentChapters({ scent, note, onSelect }: { scent: Scent; note: number; onSelect: (note: number) => void }) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const chapter = scentChapters[note];
  const stage = (scent.profile ?? emptyAromaProfile())[chapter.key];
  const selectNote = (index: number, focus = false) => { onSelect(index); if (focus) tabs.current[index]?.focus(); };
  return <div className="scent-chapters">
    <p className="note-instruction">Выберите главу, чтобы исследовать аромат</p>
    <div className="note-tabs" role="tablist" aria-label={`Главы аромата ${scent.name}`}>
      {scentChapters.map(({ label }, index) => <button ref={element => { tabs.current[index] = element; }} key={label} type="button" role="tab" aria-selected={note === index} aria-controls="note-panel" id={`note-tab-${index}`} tabIndex={note === index ? 0 : -1} onClick={() => selectNote(index)} onKeyDown={event => {
        const next = event.key === "ArrowRight" ? (index + 1) % 3 : event.key === "ArrowLeft" ? (index + 2) % 3 : event.key === "Home" ? 0 : event.key === "End" ? 2 : null;
        if (next !== null) { event.preventDefault(); selectNote(next, true); }
      }}><span>0{index + 1}</span><strong>{label}</strong></button>)}
    </div>
    <div className="note-panel" key={note} id="note-panel" role="tabpanel" aria-labelledby={`note-tab-${note}`} tabIndex={0}>
      <span className="eyebrow">{chapter.title}</span><h3>{stage.notes || chapter.label}</h3>
      {stage.description && <p className="note-mobile-description">{stage.description}</p>}
    </div>
  </div>;
}

function sameCandle(a: CandleSelection, b: CandleSelection) {
  return a.productId === b.productId && a.colorId === b.colorId && a.scentId === b.scentId;
}

function ProductDetails() {
  const shop = useShopping();
  const detail = shop.detail;
  const product = shop.products.find(product => product.id === detail?.productId);
  if (!product || !detail) return null;
  const index = detail.catalog.findIndex(item => sameCandle(item, detail));
  const navigation = (mobile = false) => <nav className={`detail-product-navigation${mobile ? " mobile-product-navigation" : " outside-product-navigation"}`} aria-label="Свечи в выбранном каталоге">
    <button className="product-previous" type="button" aria-label="Предыдущая свеча" disabled={index <= 0} onClick={() => shop.moveProduct(-1)}><ArrowIcon direction="left" /></button>
    <span role="status" aria-live="polite">{index + 1} / {detail.catalog.length}</span>
    <button className="product-next" type="button" aria-label="Следующая свеча" disabled={index < 0 || index >= detail.catalog.length - 1} onClick={() => shop.moveProduct(1)}><ArrowIcon direction="right" /></button>
  </nav>;
  return <Modal className="product-dialog" label={`${product.name} — карточка свечи`} onClose={shop.closeProduct} navigation={navigation()}>
    <div className="detail-toolbar">
      {navigation(true)}
      <button type="button" className="icon-button detail-close" aria-label="Закрыть карточку свечи" onClick={shop.closeProduct}>×</button>
    </div>
    <ProductDetailContent key={`${detail.productId}:${detail.scentId}:${detail.colorId}`} product={product} />
  </Modal>;
}

export function ProductDetailContent({ product, standalone = false }: { product: Product; standalone?: boolean }) {
  const Heading = standalone ? "h1" : "h2";
  const shop = useShopping();
  const [scentId, setScentId] = useState(shop.detail?.scentId); const [colorId, setColorId] = useState(shop.detail?.colorId); const [quantity, setQuantity] = useState(1);
  const profiles = product.hasVariants ? shop.scents.filter(s => availableVariants(product).some(v => v.scentId === s.id)) : shop.scents.filter(scent => !product.scentId || scent.id === product.scentId);
  const palette = product.hasVariants ? shop.colors.filter(c => availableVariants(product).some(v => v.colorId === c.id)) : shop.colors.filter(color => !product.colorId || color.id === product.colorId);
  const scent = profiles.find(s => s.id === (product.scentId ?? scentId)); const color = palette.find(c => c.id === (product.colorId ?? colorId));
  const variant = scent && color ? variantFor(product, scent, color) : undefined;
  const inCart = shop.cart.reduce((sum, line) => sum + (!isCustom(line) && line.productId === product.id && line.variantId === (variant?.id ?? null) ? line.quantity : 0), 0);
  const available = scent && color ? Math.max(0, stockFor(product, scent, color) - inCart) : 0; const photo = photograph(product, color, scent);
  const photos = [...new Set([photo.src, ...productImages(product)].filter((src): src is string => !!src))];
  const carousel = useRef<PhotoCarouselHandle>(null);
  const swipeRef = useProductSwipe({ onPhoto: offset => carousel.current?.move(offset), onPhotoDrag: distance => carousel.current?.drag(distance), onPhotoCancel: () => carousel.current?.cancel(), onProduct: standalone ? () => {} : shop.moveProduct, onClose: standalone ? () => window.location.assign("/#collection") : shop.closeProduct });
  return <div ref={swipeRef} className="product-detail-body" data-product-id={product.id}>{photos.length ? <PhotoCarousel photos={photos} label={`${product.name}${color ? ` · ${color.name}` : ""}`} controlsRef={carousel} /> : <div className="detail-gallery" role="region" aria-label="Фотографии свечи"><div className="detail-photo"><CandleVisual {...visualData(product, color)} label={product.name} /></div></div>}<div className="detail-content"><div className="detail-information" tabIndex={0} role="region" aria-label="Описание и параметры свечи"><div className="detail-kicker"><span className="eyebrow">СВЕЧА РУЧНОЙ РАБОТЫ</span><span className="eyebrow">ТИХО</span></div><Heading>{product.name}</Heading><p>{product.notes}</p>
    {!product.colorId && <fieldset className="detail-colors"><legend>Цвет</legend>{palette.map(c => <button key={c.id} type="button" className="color-filter-option" aria-label={`Выбрать цвет: ${c.name}`} aria-pressed={color?.id === c.id} onClick={() => { setColorId(c.id); setQuantity(1); }}><i style={{ background: c.hex }} /><span>{c.name}</span></button>)}</fieldset>}
    {!product.scentId && <><label className="detail-scent-label" htmlFor="detail-scent">Аромат</label><select id="detail-scent" value={scent?.id ?? ""} onChange={event => { setScentId(Number(event.target.value)); setQuantity(1); }}><option value="" disabled>Выберите аромат</option>{profiles.map(profile => <option key={profile.id} value={profile.id}>{aromaTitle(profile.name)}</option>)}</select></>}
    <dl className="detail-specs"><div><dt>Аромат</dt><dd>{aromaTitle(scent?.name) ?? "Выберите аромат"}</dd></div><div><dt>Ноты</dt><dd>{scent?.notes.join(" · ") || "Выберите аромат"}</dd></div><div><dt>{product.accentColor ? "Корпус" : "Цвет"}</dt><dd>{color?.name ?? "Выберите цвет"}</dd></div>{product.accentColor && <div><dt>Декор</dt><dd>{product.accentColor.name}</dd></div>}<div><dt>Форма</dt><dd>{product.form?.name ?? candleShapes[productShape(product)]}</dd></div>{product.volumeMl != null && <div><dt>Объём</dt><dd>{product.volumeMl} мл</dd></div>}{productDimensionFields.map(({ key, label }) => product[key] != null && <div key={key} className="detail-dimension"><dt>{label}</dt><dd>{product[key].toLocaleString("ru-RU")} см</dd></div>)}<div><dt>Доступно</dt><dd>{!scent || !color ? "Выберите цвет и аромат" : available ? `${available} шт.` : "Это сочетание пока недоступно"}</dd></div></dl></div><div className="detail-footer"><span>{money(product.price)}</span><div className="qty-picker" aria-label="Количество свечей"><button type="button" aria-label="Уменьшить количество" disabled={quantity <= 1} onClick={() => setQuantity(value => value - 1)}>−</button><output aria-live="polite">{quantity}</output><button type="button" aria-label="Увеличить количество" disabled={quantity >= Math.min(99, available)} onClick={() => setQuantity(value => value + 1)}>+</button></div></div><button type="button" className="button button-dark" disabled={!scent || !color || quantity > available || shop.locked} onClick={() => { if (scent && color && shop.addProduct(product, scent, color, quantity)) { if (standalone) shop.setCartOpen(true); else shop.closeProduct(); } }}>Добавить в корзину <span aria-hidden="true">+</span></button>{photo.preview && <p className="detail-notice">Показан силуэт формы в выбранном цвете. Фотографию готовой свечи можно уточнить у мастерской.</p>}<p className="detail-notice">Сделано вручную в Сочи. Гипсовая ёмкость, соевый воск и ароматическая композиция. Ставьте свечу на устойчивую негорючую поверхность вдали от детей, животных и горючих предметов. Не оставляйте огонь без присмотра.</p><p className="detail-notice"><a href="/sale" target="_blank" rel="noopener noreferrer"><u>Продавец, доставка, оплата и возврат</u></a></p></div></div>;
}

function CustomPreview({ recipe, silhouette, shape, formName, color, colorName, twoTone, accentColor }: CandleVisualData & { recipe: Recipe; formName?: string }) {
  if (recipe.formId !== undefined) return <div className="cart-custom-preview"><CandlePreview silhouette={silhouette} shape={shape} color={color ?? atelierColorHex[recipe.color]} twoTone={twoTone} accentColor={accentColor} label={`${recipeFormName(recipe, formName)}, ${colorName ?? atelierColors[recipe.color]}`} /></div>;
  const positions = { black: "0%", ivory: "33.333333%", red: "66.666667%", rose: "100%" };
  return <div className="cart-custom-preview"><span className="candle-atlas" role="img" aria-label={`${recipeFormName(recipe)}, ${atelierColors[recipe.color]}`} data-shape={recipe.shape} style={{ "--color-x": positions[recipe.color] } as CSSProperties} /></div>;
}
export function CartOverlay() {
  const shop = useShopping(); const [delivery, setDelivery] = useState("pickup");
  const unavailable = shop.items.some(item => item.quantity > item.available);
  const hasFormRecipes = shop.items.some(item => item.customRecipe?.formId !== undefined);
  return <>{shop.detail && <ProductDetails />}
    {shop.cartOpen && <Modal className="cart-dialog" label="Ваша корзина" onClose={() => shop.setCartOpen(false)}><div className="dialog-inner"><header className="dialog-header"><div><span className="eyebrow">ВАШ ВЕЧЕР НАЧИНАЕТСЯ ЗДЕСЬ</span><h2>Ваша корзина</h2></div><button className="icon-button close-cart" type="button" aria-label="Закрыть корзину" disabled={shop.submitting} onClick={() => shop.setCartOpen(false)}>×</button></header>
      {shop.receipt ? <div className="order-success"><span className="empty-mark">тихо</span><h3>Ваш вечер уже ближе</h3><p role="status">Заказ <strong>{shop.receipt.orderNumber}</strong> сохранён и передан в мастерскую.</p><p>{shop.receipt.quotePending ? `Стоимость индивидуальных свечей мастер согласует с вами.${shop.receipt.total ? ` Свечи из коллекции: ${money(shop.receipt.total)}.` : ""}` : `Свечи в заказе: ${money(shop.receipt.total)}.`} Доставка рассчитывается отдельно. <a href="/sale#section-3" target="_blank" rel="noopener noreferrer"><u>Отмена и возврат</u></a></p>{shop.receipt.message && <OrderMessengers key={shop.receipt.orderNumber} message={shop.receipt.message} requestKey={shop.receipt.requestKey} />}<p>Мы свяжемся с вами по указанным контактам, чтобы подтвердить детали и способ оплаты.</p><button className="button button-dark" onClick={() => shop.setCartOpen(false)}>Продолжить знакомство <span aria-hidden="true"><ArrowIcon /></span></button></div> : !shop.items.length && !shop.pending ? <div className="empty-cart"><span className="empty-mark">тихо</span><p>Здесь пока ТИХО</p><span>Выберите аромат, который хочется взять с собой.</span><button type="button" className="button button-dark" onClick={() => { shop.setCartOpen(false); if (document.getElementById("collection")) scrollToSection("collection", reducedMotion() ? "instant" : "smooth"); else window.location.assign("/#collection"); }}>К коллекции <span aria-hidden="true"><ArrowIcon /></span></button></div> : <>
        <div className="cart-items" id="cart-items">{shop.items.map(item => <article className={`cart-item${item.customRecipe ? " custom" : ""}`} key={item.key}>{item.customRecipe ? <CustomPreview recipe={item.customRecipe} formName={item.formName} silhouette={item.silhouette} shape={item.shape} color={item.color} colorName={item.colorName} twoTone={item.twoTone} accentColor={item.accentColor} /> : <div className="cart-candle-visual"><CandleVisual src={item.image} silhouette={item.silhouette} shape={item.shape} color={item.color} twoTone={item.twoTone} accentColor={item.accentColor} label={item.name} /></div>}<div><h3>{item.name}</h3><p className="cart-recipe">{item.scentName}</p><span className="cart-item-price">{item.price === null ? "Стоимость по запросу" : money(item.price * item.quantity)}</span><div className="quantity-row"><button type="button" aria-label={`Уменьшить количество ${item.name}`} disabled={shop.locked} onClick={() => shop.changeQuantity(item.key, -1)}>−</button><span aria-label="Количество">{item.quantity}</span><button type="button" aria-label={`Увеличить количество ${item.name}`} disabled={shop.locked || item.quantity >= Math.min(99, item.available)} onClick={() => shop.changeQuantity(item.key, 1)}>+</button><button className="remove-item" type="button" aria-label={`Удалить ${item.name}`} disabled={shop.locked} onClick={() => shop.remove(item.key)}>Удалить</button></div>{!shop.loading && !shop.catalogError && !shop.pending && !(item.customRecipe?.formId !== undefined && (shop.formsLoading || shop.formsError)) && item.quantity > item.available && <p className="stock-error">{item.available ? `Доступно ${item.available} шт. Уменьшите количество.` : item.customRecipe ? item.customRecipe.scentId !== undefined ? "Форма, цвет или аромат больше недоступны. Удалите эту свечу и выберите новое сочетание в мастерской." : "Форма больше недоступна. Удалите эту свечу и выберите другую форму в мастерской." : "Вариант больше недоступен. Удалите его из корзины."}</p>}</div></article>)}</div>
        {!!shop.items.length && <><div className="order-total"><span>{shop.hasCustom ? "Предварительно, без доставки" : "Итого без доставки"}</span><strong>{shop.hasCustom ? shop.total ? `${money(shop.total)} + по запросу` : "По запросу" : money(shop.total)}</strong></div>{shop.hasCustom && <p className="checkout-note">Стоимость индивидуальных свечей не включена в сумму. Мастер согласует состав, возможность изготовления и цену до начала работы.</p>}</>}
        <p className="checkout-note">Отправка заявки не списывает деньги. До оплаты мастерская уточнит наличие, стоимость доставки, итоговую сумму и срок передачи. Оплата переводом или через СБП. <a href="/sale" target="_blank" rel="noopener noreferrer"><u>Условия покупки, возврат и контакты продавца</u></a></p>
        {shop.pending ? <div className="pending-order"><p>Состав и контакты сохранены для этого запроса. Уточним результат отправки, прежде чем менять заказ.</p><OrderConsent version={shop.consentVersion} checked={shop.consentAccepted} onChange={shop.setConsentAccepted} disabled={shop.submitting} /><button className="button button-dark" type="button" disabled={shop.submitting || !shop.consentAccepted} onClick={shop.retryOrder}>{shop.submitting ? "Получаем подтверждение…" : "Повторить отправку"}<span aria-hidden="true"><ArrowIcon /></span></button></div> : <form id="checkout-form" className="live-checkout" onSubmit={shop.submitOrder}><h3>Давайте познакомимся</h3><fieldset disabled={shop.submitting}><label>Ваше имя<input name="name" autoComplete="given-name" placeholder="Имя" required maxLength={160} /></label><label>Телефон<input name="phone" type="tel" autoComplete="tel" placeholder="+7" required minLength={7} maxLength={40} /></label><label>Способ доставки<select name="delivery" value={delivery} onChange={event => setDelivery(event.target.value)}><option value="pickup">В пункт выдачи</option><option value="courier">Курьером</option></select></label><label>{delivery === "courier" ? "Город и адрес доставки" : "Город и пункт выдачи"}<input name="address" autoComplete="street-address" placeholder="Город и адрес" required maxLength={1000} /></label><label>Комментарий к заказу<textarea name="comment" rows={3} maxLength={2000} placeholder="Пожелания, упаковка или удобное время для связи" /></label><OrderConsent version={shop.consentVersion} checked={shop.consentAccepted} onChange={shop.setConsentAccepted} disabled={shop.submitting} /><button className="button button-dark" type="submit" disabled={shop.loading || !!shop.catalogError || unavailable || !shop.items.length || !shop.consentAccepted}>Отправить заказ <span aria-hidden="true"><ArrowIcon /></span></button>{unavailable && !shop.loading && !shop.catalogError && <p className="stock-error">Проверьте доступность свечей в корзине.</p>}{hasFormRecipes && shop.formsLoading && <p role="status">Проверяем доступность выбранных форм…</p>}{hasFormRecipes && shop.formsError && <div role="alert" className="stock-error">{shop.formsError}<button type="button" className="text-link" onClick={() => void shop.loadForms()}>Обновить формы <ArrowIcon /></button></div>}{shop.catalogError && <div role="alert" className="stock-error">{shop.catalogError}<button type="button" className="text-link" onClick={() => void shop.loadCatalog()}>Обновить коллекцию <ArrowIcon /></button></div>}</fieldset></form>}
        {!shop.consentVersion && !shop.consentError && <p className="checkout-note" role="status">Загружаем условия обработки данных…</p>}
        {shop.consentError && <div role="alert" className="stock-error">{shop.consentError}<button type="button" className="text-link" onClick={() => void shop.loadConsent()}>Загрузить согласие</button></div>}
        {shop.orderError && <p className="order-error" role="alert">{shop.orderError}</p>}
      </>}
    </div></Modal>}
    {shop.count > 0 && <button className="floating-cart" type="button" aria-haspopup="dialog" aria-label={`Открыть корзину, товаров: ${shop.count}`} aria-hidden={shop.cartOpen || !!shop.detail} tabIndex={shop.cartOpen || shop.detail ? -1 : 0} onClick={() => { shop.dismissToast(); shop.setCartOpen(true); }}><svg aria-hidden="true" viewBox="0 0 24 26" fill="none"><path d="M5 8h14l1 15H4L5 8Z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></svg><span className="floating-cart-label">Корзина</span><span className="floating-cart-count">{shop.count > 99 ? "99+" : shop.count}</span></button>}
    <div className={`toast${shop.toast ? " show" : ""}`} role="status" aria-live="polite"><span>{shop.toast}</span><button type="button" id="toast-cart" onClick={() => { shop.dismissToast(); shop.setCartOpen(true); }}>В корзину <ArrowIcon /></button><button type="button" id="toast-close" aria-label="Закрыть уведомление" onClick={shop.dismissToast}>×</button></div>
  </>;
}
