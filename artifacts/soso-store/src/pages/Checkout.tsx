import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { OwnedShopperAuthProvider } from "@/components/account/OwnedShopperAuthProvider";
import { CheckoutAccountPanel } from "@/components/account/CheckoutAccountPanel";
import { ChevronLeft, LockKeyhole, MessageCircle } from "lucide-react";
import { Seo } from "@/components/Seo";
import { CurrencyNotice } from "@/components/CurrencySelector";
import { QuoteReview } from "@/components/checkout/QuoteReview";
import { DomesticDeliveryFields } from "@/components/checkout/DomesticDeliveryFields";
import { DeliveryLocationPicker, type DeliveryLocationPickerHandle } from "@/components/checkout/DeliveryLocationPicker";
import type { DeliveryDestinationConfirmation } from "@workspace/api-client-react";
import { CustomSizingFields } from "@/components/checkout/CustomSizingFields";
import { customSizingOrderNotes } from "@/lib/custom-sizing";
import { deliveryAddressFailureMessage, deliveryFromForm, type ConfirmedDeliveryLocation } from "@/lib/domestic-delivery";
import { useCart } from "@/context/CartContext";
import { clearCheckoutOperation, commerceGateway, CommerceRemoteError, savePaymentAttempt, type CommerceDiscovery, type CommerceQuote, type PickupLocation } from "@/lib/commerce";
import { naira } from "@/lib/utils";
import { trackStorefrontEvent } from "@/components/ConsentManager";
import { StylistEnquiryDialog } from "@/components/StylistEnquiryDialog";
import { PlatformContentState, usePlatformContent } from "@/data/platformContent";

type CheckoutState = "ready" | "reviewing" | "processing" | "payment-unavailable";

function moneyFromMinor(minor: string, currency: string, minorUnitExponent = 2) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(BigInt(minor)) / (10 ** minorUnitExponent));
  } catch {
    return `${currency} ${minor}`;
  }
}

export default function Checkout() {
  // Guest checkout never waits on a remote profile; the session only enriches it.
  return (
    <OwnedShopperAuthProvider>
      <CheckoutContent />
    </OwnedShopperAuthProvider>
  );
}

function CheckoutContent() {
  const formRef = useRef<HTMLFormElement>(null);
  const locationPickerRef = useRef<DeliveryLocationPickerHandle>(null);
  const [accountReady, setAccountReady] = useState(false);
  const { items, cartTotal, openDrawer } = useCart();
  const [state, setState] = useState<CheckoutState>("ready");
  const [message, setMessage] = useState("");
  const [deliveryLocationHelp, setDeliveryLocationHelp] = useState<string | null>(null);
  const [deliveryDestination, setDeliveryDestination] = useState({ address: "", city: "", region: "", postalCode: "" });
  const [deliveryConfirmation, setDeliveryConfirmation] = useState<ConfirmedDeliveryLocation | null>(null);
  const quoteGeneration = useRef(0);
  const [discovery, setDiscovery] = useState<CommerceDiscovery | null>(null);
  const [quote, setQuote] = useState<CommerceQuote | null>(null);
  const [provider, setProvider] = useState<CommerceDiscovery["paymentMethods"]["providers"][number]["provider"] | "">("");
  const [method, setMethod] = useState<CommerceDiscovery["paymentMethods"]["providers"][number]["methods"][number] | "">("");
  const currency = "NGN";
  const [fulfillmentType, setFulfillmentType] = useState<"pickup" | "delivery">("pickup");
  const [quotedDeliveryAddress, setQuotedDeliveryAddress] = useState<string | undefined>();
  const [locations, setLocations] = useState<PickupLocation[]>([]);
  const [locationId, setLocationId] = useState("");
  const [stylistOpen, setStylistOpen] = useState(false);
  const platform = usePlatformContent();
  const platformStateCopy = platform.data?.content.site.platformState;
  const copy = platform.data?.content.pages.checkout;
  const cartSignature = useMemo(() => JSON.stringify(items.map((item) => [
    item.commerceProductId, item.commerceVariantId, item.quantity, item.selectedColourId, item.selectedColourHex, item.customColour ?? "",
  ])), [items]);
  useEffect(() => {
    quoteGeneration.current++;
    setQuote(null);
    setState("ready");
  }, [cartSignature]);
  const readyProviders = useMemo(
    () => discovery?.paymentMethods.providers.filter((item) => item.eligible && item.chargeCurrencies.includes(currency) && item.settlementCurrencies.includes(currency)) ?? [],
    [currency, discovery],
  );
  const selectedProvider = readyProviders.find((item) => item.provider === provider);
  const canPickup = Boolean(discovery?.fulfillmentOptions?.includes("pickup") && locationId && locations.some((location) => location.id === locationId));
  const canDeliver = Boolean(discovery?.fulfillmentOptions?.includes("delivery"));
  const fulfillmentReady = fulfillmentType === "pickup" ? canPickup : canDeliver;
  useEffect(() => {
    let active = true;
    commerceGateway.discover("NG", currency).then((data) => {
      if (!active) return;
      setDiscovery(data);
      const selected = data.paymentMethods.providers.find((item) => item.eligible && item.chargeCurrencies.includes(currency) && item.settlementCurrencies.includes(currency));
      setProvider(selected?.provider ?? "");
      setMethod(selected?.methods[0] ?? "");
    }).catch(() => { if (active) setDiscovery(null); });
    return () => { active = false; };
  }, [currency]);
  useEffect(() => {
    let active = true;
    commerceGateway.listPickupLocations().then((next) => {
      if (!active) return;
      setLocations(next);
      setLocationId((current) => next.some((location) => location.id === current) ? current : next[0]?.id ?? "");
    }).catch(() => {
      if (active) { setLocations([]); setLocationId(""); }
    });
    return () => { active = false; };
  }, []);
  if (!platform.data || !copy) return <PlatformContentState loading={platform.isLoading} error={platform.isError} copy={platformStateCopy} />;

  const handleInvalid = (e: React.InvalidEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    trackStorefrontEvent("checkout_field_error", { fieldName: e.currentTarget.name });
  };
  const invalidateQuote = () => {
    quoteGeneration.current++;
    setQuote(null);
    setMessage("");
    setDeliveryLocationHelp(null);
    setState("ready");
  };
  const locationChanged = (confirmation: DeliveryDestinationConfirmation | null) => {
    setDeliveryConfirmation(confirmation ? { ...confirmation, address: deliveryDestination.address } : null);
    if (!confirmation) { invalidateQuote(); setState("ready"); }
  };

  const startCheckout = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accountReady) return;
    if (!fulfillmentReady) {
      setState("payment-unavailable");
      setMessage("Selected fulfilment is unavailable. No payment has been taken.");
      return;
    }
    if (quote && Date.now() >= Date.parse(quote.expiresAt)) {
      clearCheckoutOperation();
      setQuote(null);
      setState("ready");
      setMessage("Your quote has expired. Please create and review a new quote.");
      return;
    }
    if (!provider || !method) {
      setState("payment-unavailable");
      setMessage(copy.paymentUnavailableMessage);
      return;
    }
    const form = new FormData(event.currentTarget);
    const generation = quoteGeneration.current;
    let confirmedLocation = deliveryConfirmation;
    if (fulfillmentType === "delivery" && (!confirmedLocation
      || confirmedLocation.address !== deliveryFromForm(form).address
      || Date.parse(confirmedLocation.expiresAt) <= Date.now())) {
      setState("processing");
      const next = await locationPickerRef.current?.confirm();
      if (!next) { setState("ready"); return; }
      if (generation !== quoteGeneration.current) { setState("ready"); return; }
      confirmedLocation = { ...next, address: deliveryFromForm(form).address };
    }
    let notes: string;
    try {
      notes = customSizingOrderNotes(form, items.some((item) => item.size === "Custom"));
    } catch (error) {
      setState("ready");
      setMessage(error instanceof Error ? error.message : "Check your custom sizing instructions.");
      return;
    }
    setState("processing");
    setMessage("");
    setDeliveryLocationHelp(null);
    trackStorefrontEvent("checkout_started", {
      itemIds: items.map((item) => item.commerceVariantId ?? item.commerceProductId ?? item.slug),
      value: cartTotal,
      currency: "NGN",
      itemCount: items.reduce((count, item) => count + item.quantity, 0),
    });
    trackStorefrontEvent("checkout_form_completed", { itemCount: items.reduce((count, item) => count + item.quantity, 0) });
    trackStorefrontEvent("payment_clicked", { itemCount: items.reduce((count, item) => count + item.quantity, 0) });
    trackStorefrontEvent("cta_clicked", { ctaLabel: "proceed_to_payment" });

    try {
        const request: Parameters<typeof commerceGateway.createQuote>[0] = {
          customer: {
            name: String(form.get("name") || ""),
            email: String(form.get("email") || ""),
            phone: String(form.get("phone") || ""),
            },
            fulfillment: fulfillmentType === "pickup"
              ? { type: "pickup", locationId }
              : deliveryFromForm(form, confirmedLocation),
            notes,
          items,
          displayCurrency: currency,
          paymentProvider: provider,
          paymentMethod: method,
        };
        if (!quote) {
          const nextQuote = await commerceGateway.createQuote(request);
          if (generation !== quoteGeneration.current) return;
          setQuote(nextQuote);
          setQuotedDeliveryAddress(request.fulfillment.type === "delivery" ? request.fulfillment.address : undefined);
          setState("reviewing");
          return;
        }
        const result = await commerceGateway.createCheckoutSession({ ...request, quoteId: quote.id });
         if (generation !== quoteGeneration.current) return;
        if (result.checkoutUrl) {
          savePaymentAttempt(result.attemptId);
          window.location.assign(result.checkoutUrl);
          return;
        }
        trackStorefrontEvent("checkout_payment_unavailable");
        setState("payment-unavailable");
        setMessage(copy.paymentUnavailableMessage);
    } catch (error) {
        if (generation !== quoteGeneration.current) return;
         // Mapping failures are not proof that the shopper's address is wrong.
         // Preserve their wording and provide location help without marking the
         // street field invalid or reporting a shopper validation error.
        const addressMessage = !quote && fulfillmentType === "delivery" && error instanceof CommerceRemoteError
          ? deliveryAddressFailureMessage(error.code) : null;
        if (addressMessage) {
           if (error instanceof CommerceRemoteError
             && /delivery_(?:point|confirmation|destination)|delivery_address_not_found/i.test(error.code)) {
             locationPickerRef.current?.resetConfirmation();
           }
           setDeliveryLocationHelp(addressMessage);
           setState("ready");
           setMessage("");
          return;
        }
        if (error instanceof CommerceRemoteError && (error.status === 410 || error.code === "QUOTE_EXPIRED_REQUOTE_REQUIRED")) {
          clearCheckoutOperation();
          setQuote(null);
          setState("ready");
          setMessage("Your quote expired or changed. Please create and review a new quote.");
          return;
        }
        trackStorefrontEvent("checkout_payment_unavailable");
        setState("payment-unavailable");
        setMessage(copy.paymentUnavailableMessage);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 lg:px-12 py-12 md:py-18 bg-background text-foreground">
      <Seo
        title={copy.seo.title}
        description={copy.seo.description}
        path="/checkout"
        noIndex
      />
      <Link href={copy.backCta.href} className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-secondary hover:text-foreground">
        <ChevronLeft size={15} /> {copy.backCta.label}
      </Link>
      <div className="grid lg:grid-cols-[1fr_0.8fr] gap-10 lg:gap-16 mt-10">
        <section>
          <p className="text-[11px] tracking-[0.3em] uppercase text-secondary">{copy.eyebrow}</p>
          <h1 className="soso-display font-normal text-4xl md:text-5xl text-foreground mt-3">{copy.title}</h1>
          <p className="mt-4 text-sm leading-relaxed text-secondary max-w-xl">
             {copy.intro}
          </p>

          <CurrencyNotice className="mt-4" />
          {items.length === 0 ? (
            <div className="mt-10 border border-border p-7">
               <p className="soso-display text-2xl">{copy.emptyMessage}</p>
               <Link href={copy.emptyCta.href} className="inline-block mt-5 text-sm text-foreground underline underline-offset-4">{copy.emptyCta.label}</Link>
            </div>
          ) : (
            <>
            <CheckoutAccountPanel
              formRef={formRef}
              fulfillmentType={fulfillmentType}
              onReadyChange={setAccountReady}
              onIdentityChange={() => { quoteGeneration.current++; setQuote(null); setState("ready"); }}
            />
            <form ref={formRef} className="mt-6" onSubmit={startCheckout} onChange={(event) => {
              invalidateQuote();
              const name = event.target.getAttribute("name") ?? "";
              if (["address", "addressLine2", "city", "region", "postalCode", "fulfillmentType"].includes(name)) {
                const fields = deliveryFromForm(new FormData(event.currentTarget));
                setDeliveryDestination({ address: fields.address, city: fields.shippingAddress.city, region: fields.shippingAddress.region, postalCode: fields.shippingAddress.postalCode });
                setDeliveryConfirmation(null);
              }
              if (deliveryLocationHelp && ["address", "addressLine2", "city", "region", "postalCode", "fulfillmentType"].includes(name)) {
                setDeliveryLocationHelp(null);
                setMessage("");
                setState("ready");
              }
            }}>
              <fieldset disabled={state === "processing"} className="min-w-0 space-y-5">
              {items.some((item) => item.size === "Custom") && <CustomSizingFields />}
              <div className="grid sm:grid-cols-2 gap-5">
                <label className="text-sm">
                  {copy.nameLabel}
                  <input required name="name" autoComplete="name" onInvalid={handleInvalid} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground" />
                </label>
                <label className="text-sm">
                  {copy.phoneLabel}
                  <input required name="phone" autoComplete="tel" inputMode="tel" onInvalid={handleInvalid} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground" />
                </label>
              </div>
              <label className="text-sm block">
                  {copy.emailLabel}
                <input required type="email" name="email" autoComplete="email" onInvalid={handleInvalid} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground" />
              </label>
               <fieldset className="space-y-3 text-sm">
                 <legend>Fulfilment</legend>
                 <label className="flex items-center gap-2">
                   <input type="radio" name="fulfillmentType" value="pickup" checked={fulfillmentType === "pickup"}
                     disabled={!canPickup} onChange={() => { setFulfillmentType("pickup"); invalidateQuote(); }} />
                   Collect from SOSO
                 </label>
                 <label className="flex items-center gap-2">
                   <input type="radio" name="fulfillmentType" value="delivery" checked={fulfillmentType === "delivery"}
                     disabled={!canDeliver} onChange={() => { setFulfillmentType("delivery"); invalidateQuote(); }} />
                   Delivery within Nigeria {canDeliver ? "" : "(not enabled for this store)"}
                 </label>
               </fieldset>
               {fulfillmentType === "pickup" && (
                 <label className="text-sm block">
                   Pickup location
                   <select required value={locationId} onChange={(event) => { setLocationId(event.target.value); invalidateQuote(); }} disabled={!canPickup}
                     className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground">
                     {!locations.length && <option value="">No pickup location available</option>}
                     {locations.map((location) => <option key={location.id} value={location.id}>{location.name} — {location.address}, {location.city}</option>)}
                   </select>
                 </label>
               )}
               {fulfillmentType === "delivery" && (
                 <fieldset disabled={state === "processing"} className="min-w-0 space-y-6">
                   <DomesticDeliveryFields help={deliveryLocationHelp} />
                   <DeliveryLocationPicker ref={locationPickerRef} key={deliveryDestination.postalCode}
                     address={deliveryDestination.address} city={deliveryDestination.city} region={deliveryDestination.region}
                     onChange={locationChanged} disabled={state === "processing"} />
                 </fieldset>
               )}
               {!canPickup && !canDeliver && <p role="alert" className="text-sm text-destructive">Fulfilment is unavailable. Checkout is paused; no payment has been taken.</p>}
              <label className="text-sm block">
                 {copy.notesLabel} <span className="opacity-60">({copy.optionalLabel})</span>
                <textarea name="deliveryNote" maxLength={650} rows={3} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground" />
              </label>
               <p className="text-xs leading-relaxed text-secondary">
                 {fulfillmentType === "pickup" ? "We will confirm collection details after payment." : copy.deliveryNote}
               </p>
               <div className="grid sm:grid-cols-2 gap-5">
                 <label className="text-sm">
                   Currency
                    <span className="mt-2 block border border-border px-4 py-3.5">NGN — Nigerian naira</span>
                 </label>
                 <label className="text-sm">
                   Payment method
                   <select value={provider} onChange={(event) => { const next = readyProviders.find((item) => item.provider === event.target.value); setProvider(event.target.value as typeof provider); setMethod(next?.methods[0] ?? ""); setQuote(null); }} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground" disabled={!readyProviders.length}>
                     {readyProviders.map((item) => <option key={item.provider} value={item.provider}>{item.provider}</option>)}
                   </select>
                   {selectedProvider && selectedProvider.methods.length > 1 && (
                     <select value={method} onChange={(event) => { setMethod(event.target.value as typeof method); setQuote(null); }} className="mt-2 w-full bg-transparent border border-border px-4 py-3.5 outline-none focus:border-foreground">
                       {selectedProvider.methods.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                     </select>
                   )}
                 </label>
               </div>
               {quote && (
                  <QuoteReview
                    formattedTotal={moneyFromMinor(quote.amounts.totalMinor, quote.currency, quote.currencyMinorUnitExponents?.[quote.currency] ?? 2)}
                    currency={quote.currency}
                    chargeCurrency={quote.chargeCurrency}
                    expiresAt={quote.expiresAt}
                    paymentProvider={selectedProvider?.provider}
                    paymentMethod={method || undefined}
                    collectionLabel={fulfillmentType === "pickup" ? (locations.find((location) => location.id === locationId)?.name ?? "Collect from SOSO") : "Delivery"}
                    deliveryAddress={fulfillmentType === "delivery" ? quotedDeliveryAddress : undefined}
                    shippingCost={fulfillmentType === "delivery" ? moneyFromMinor(quote.amounts.shippingMinor, quote.currency, quote.currencyMinorUnitExponents?.[quote.currency] ?? 2) : undefined}
                  />
               )}
               {state === "ready" && message && (
                 <p role="status" className="text-sm text-secondary">{message}</p>
               )}

              {state === "payment-unavailable" && (
                <div role="alert" className="border border-destructive/20 bg-destructive/10 p-4 text-sm leading-relaxed text-destructive">
                   <p>{message}</p>
                   <div className="mt-4 flex flex-wrap gap-3">
                       <button type="submit" className="border border-destructive/30 px-3 py-2 text-xs font-semibold uppercase tracking-[.14em] text-destructive hover:bg-destructive hover:text-white">
                          {copy.retryLabel}
                       </button>
                      <button type="button" onClick={openDrawer} className="px-3 py-2 text-xs font-semibold uppercase tracking-[.14em] text-foreground underline underline-offset-4">
                        {copy.returnToBagLabel.replace(/bag/i, 'Cart')}
                      </button>
                   </div>
                </div>
              )}
               <button disabled={!accountReady || state === "processing" || !discovery || !readyProviders.length || !fulfillmentReady} className="w-full py-4 text-[13px] uppercase tracking-[.2em] font-bold disabled:opacity-70 bg-foreground text-background transition-colors hover:opacity-90">
                <LockKeyhole size={16} className="inline mr-2" />
                  {state === "processing" ? copy.processingLabel : quote ? "Confirm secure quote"
                    : fulfillmentType === "delivery" && !deliveryConfirmation ? "Confirm location & review order"
                     : fulfillmentType === "delivery" ? "Review order & delivery charge"
                    : `${copy.paymentLabel} — ${naira(cartTotal)}`}
              </button>
               <p className="flex items-center justify-center gap-2 text-xs text-secondary"><LockKeyhole size={14} /> {copy.secureNote}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2 pt-2 text-xs text-secondary">
                 {copy.legalLinks.map((link) => <Link key={link.href} href={link.href} className="underline underline-offset-4 hover:text-foreground">{link.label}</Link>)}
                 <button type="button" onClick={() => setStylistOpen(true)} className="underline underline-offset-4 hover:text-foreground">{copy.stylistLabel}</button>
              </div>
              </fieldset>
            </form>
            </>
          )}
        </section>

        {items.length > 0 && (
          <aside className="h-fit border border-border p-6 md:p-8 bg-muted/20">
             <h2 className="soso-display text-2xl text-foreground">{copy.bagTitle.replace(/bag/i, "Cart")}</h2>
            <div className="mt-6 space-y-5">
              {items.map((item) => (
                <div key={`${item.slug}-${item.size}-${item.selectedColourId}-${item.customColour ?? ""}`} className="flex gap-4">
                  <img src={item.img} alt={item.name} width="72" height="96" className="w-[72px] h-24 object-cover" />
                  <div className="flex-1">
                    <p className="soso-display text-lg text-foreground">{item.name}</p>
                    <p className="text-xs uppercase tracking-wider text-secondary mt-1">{copy.sizeQuantityLabel.replace("{size}", item.size).replace("{quantity}", String(item.quantity))}</p>
                     <div className="flex items-center gap-2 mt-1">
                       <span className="w-3 h-3 rounded-full border border-black/10 inline-block" style={{ backgroundColor: item.customColour ? 'transparent' : item.selectedColourHex }} />
                       <p className="text-xs text-secondary">{item.customColour ?? item.selectedColourLabel ?? "Custom colour"}</p>
                     </div>
                  </div>
                  <p className="text-sm text-foreground">{naira(item.price * item.quantity)}</p>
                </div>
              ))}
            </div>
            <div className="flex justify-between border-t border-border mt-7 pt-5 text-lg text-foreground">
               <span>{copy.subtotalLabel}</span><strong>{naira(cartTotal)}</strong>
            </div>
            <button type="button" onClick={() => setStylistOpen(true)} className="mt-7 w-full flex items-center justify-center gap-2 border border-border py-3.5 text-xs uppercase tracking-[.16em] text-foreground hover:bg-muted transition-colors">
               <MessageCircle size={16} /> {copy.stylistCtaLabel}
            </button>
          </aside>
        )}
      </div>
      <StylistEnquiryDialog isOpen={stylistOpen} onClose={() => setStylistOpen(false)} productName="your order" />
    </div>
  );
}
