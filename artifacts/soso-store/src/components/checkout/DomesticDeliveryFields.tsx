import React from "react";
import { ChevronDown } from "lucide-react";

const states = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno",
  "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "Federal Capital Territory",
  "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara",
  "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers",
  "Sokoto", "Taraba", "Yobe", "Zamfara",
];
const inputClass = "mt-1.5 w-full bg-transparent border border-border px-3.5 py-3 text-[15px] outline-none transition-colors focus:border-foreground";

/** Reveal a collapsed optional field when the browser flags it invalid, so the shopper can see and fix it. */
function revealInvalid(event: React.InvalidEvent<HTMLInputElement>) {
  const details = event.currentTarget.closest("details");
  if (details && !details.open) {
    details.open = true;
    const input = event.currentTarget;
    requestAnimationFrame(() => input.focus());
  }
}

export function DomesticDeliveryFields({ help }: { help?: string | null }) {
  const hintId = React.useId();
  const errorId = React.useId();
  return (
    <fieldset className="space-y-4 text-sm" data-testid="domestic-delivery-fields">
      <legend className="flex w-full items-baseline justify-between gap-3 font-semibold">
        <span>Delivery address</span>
        <span className="text-xs font-normal text-secondary">Nigeria only</span>
      </legend>
      <label className="block">Street, area or landmark
        <input required name="address" maxLength={250} autoComplete="address-line1"
          aria-describedby={help ? `${hintId} ${errorId}` : hintId} className={inputClass} data-testid="input-address" />
        <span id={hintId} className="mt-1.5 block text-xs leading-relaxed text-secondary">
          No street number or postcode? Use your area or nearest landmark.
        </span>
      </label>
      {help && <p id={errorId} role="status" className="border border-border bg-muted/30 px-4 py-3 text-sm text-secondary">{help}</p>}
      <div className="grid gap-4 grid-cols-2">
        <label className="block">State / FCT
          <select required name="region" defaultValue="" autoComplete="address-level1" className={inputClass} data-testid="select-region">
            <option value="">Select</option>
            {states.map((state) => <option key={state} value={state}>{state}</option>)}
          </select>
        </label>
        <label className="block">City / town<input required name="city" maxLength={120} autoComplete="address-level2" className={inputClass} data-testid="input-city" /></label>
      </div>
      <details className="group border-t border-border pt-3" data-testid="details-address-extra">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-sm text-secondary hover:text-foreground [&::-webkit-details-marker]:hidden">
          <ChevronDown size={15} className="transition-transform group-open:rotate-180" />
          Add apartment or postal code (optional)
        </summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-[1fr_10rem]">
          <label className="block">Apartment, building or landmark<input name="addressLine2" maxLength={250} autoComplete="address-line2" className={inputClass} data-testid="input-address-line2" /></label>
          <label className="block">Postal code (if known)
            <input name="postalCode" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="postal-code" title="6 digits"
              onInvalid={revealInvalid} className={inputClass} data-testid="input-postal-code" />
          </label>
        </div>
      </details>
    </fieldset>
  );
}
