import type { CheckoutRequest } from "./commerce";
import type { DeliveryDestinationConfirmation } from "@workspace/api-client-react";

export type ConfirmedDeliveryLocation = DeliveryDestinationConfirmation & { address: string };

/** Only translate a known address rejection; never expose raw provider errors. */
export function deliveryAddressFailureMessage(code: string): string | null {
  if (/delivery_(?:point|confirmation|destination)/i.test(code)) {
    return "Check and confirm your delivery pin again. Keep your full street address, city and state. No payment has started.";
  }
  if (code.toLowerCase() === "delivery_address_unavailable") {
    return "The delivery location service is temporarily unavailable. Your details are still here. Please try again shortly. Payment has not started.";
  }
  if (code.toLowerCase() !== "delivery_address_not_found") return null;
  return "The map service couldn’t match this delivery address. Your address may still be correct. Keep your details and choose the matching area or delivery point below so we can calculate the charge. No house number or postcode is required. Payment has not started.";
}

export function deliveryFromForm(form: FormData, confirmation?: ConfirmedDeliveryLocation | null): Extract<CheckoutRequest["fulfillment"], { type: "delivery" }> {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const addressLines = [field("address"), field("addressLine2")].filter(Boolean);
  const region = field("region");
  const city = field("city");
  const deliveryInstructions = field("deliveryNote");
  const address = [...addressLines, city, region, "Nigeria"].join(", ");
  if (confirmation && (confirmation.address !== address || !Number.isFinite(Date.parse(confirmation.expiresAt))
    || Date.parse(confirmation.expiresAt) <= Date.now())) throw new Error("Confirm the delivery point again for this address.");
  return {
    type: "delivery", destinationCountry: "NG",
    address,
    ...(confirmation ? {
      destinationVerification: "customer_confirmed_ng" as const,
      destinationPoint: confirmation.point,
      destinationConfirmationToken: confirmation.confirmationToken,
    } : {}),
    shippingAddress: {
      country: "NG", region, city, postalCode: field("postalCode"), addressLines,
      recipientName: field("name"), recipientPhone: field("phone"),
      ...(deliveryInstructions ? { deliveryInstructions } : {}),
    },
  };
}
