import { Pricing, RenderMode } from "pricing4ts";

export type PricingData = {
  [key: string]: {
    value: string | number | boolean;
    unit?: string;
    render: RenderMode;
    addonName: string | null;
    addonValue: string | number | boolean | null;
    addonExtension: boolean;
  }[];
};

export interface FormattedNamesProp {
  [key: string]: string;
}

type BilledType = "monthly" | "annually";

interface RenderingStyles {
  plansColor?: string;
  priceColor?: string;
  periodColor?: string;
  headerColor?: string;
  namesColor?: string;
  valuesColor?: string;
  checkColor?: string;
  crossColor?: string;
  backgroundColor?: string;
  dividerColor?: string;
  billingSelectionColor?: string;
  billingSelectionBackgroundColor?: string;
  billingSelectionTextColor?: string;
  addonBackgroundColor?: string;
  addonTextColor?: string;
}

interface PricingProps {
  pricing: Pricing;
  errors: string[];
  style?: RenderingStyles;
  onApplyVariables?: (variables: Record<string, unknown>) => void;
  /**
   * What the layout follows: the window (`viewport`, the default) or the box it
   * is drawn in (`container`), so a narrow panel gets the plan cards a phone
   * gets instead of a table wider than itself.
   */
  fit?: PricingFit;
}

type PricingFit = "viewport" | "container";