import type { CheckoutRequest } from "./commerce";

/** Only translate a known address rejection; never expose raw provider errors. */
export function deliveryAddressFailureMessage(code: string): string | null {
  if (code.toLowerCase() !== "delivery_address_not_found") return null;
  return "We couldn’t locate your delivery address to calculate the delivery charge. Check the house or building number, street, city and state, and add a nearby landmark if helpful. Then review your order again. You can also choose Collect from SOSO. Payment has not started.";
}

export function deliveryFromForm(form: FormData): Extract<CheckoutRequest["fulfillment"], { type: "delivery" }> {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const addressLines = [field("address"), field("addressLine2")].filter(Boolean);
  const region = field("region");
  const city = field("city");
  const deliveryInstructions = field("deliveryNote");
  return {
    type: "delivery", destinationCountry: "NG",
    address: [...addressLines, city, region, "Nigeria"].join(", "),
    shippingAddress: {
      country: "NG", region, city, postalCode: field("postalCode"), addressLines,
      recipientName: field("name"), recipientPhone: field("phone"),
      ...(deliveryInstructions ? { deliveryInstructions } : {}),
    },
  };
}
