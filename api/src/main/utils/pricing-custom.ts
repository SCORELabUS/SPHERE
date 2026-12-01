import fs from 'fs';
import yaml from 'js-yaml';
import { Pricing } from 'pricing4ts';
import { retrievePricingFromPath } from 'pricing4ts/server';

/** The top-level `custom` object of a Pricing2Yaml text, if it has one. */
export function customOf(text: string): Record<string, unknown> | undefined {
  try {
    const data = yaml.load(text) as Record<string, unknown> | null;
    const custom = data && typeof data === 'object' ? data.custom : undefined;
    return custom && typeof custom === 'object' && !Array.isArray(custom) ? (custom as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `retrievePricingFromPath` brings a file written in an older Pricing2Yaml
 * syntax (e.g. 3.0) up to the latest one and rewrites it, and pricing4ts's
 * serializer leaves the top-level `custom` field out on the way (0.12.1). This
 * parses the file the same way and, when the rewrite lost `custom`, writes it
 * back as the author gave it, so it reaches the stored file (and, for
 * `custom.type: api-product`, the datasheet of the pricing).
 */
export function retrievePricingKeepingCustom(filePath: string): Pricing {
  const original = fs.readFileSync(filePath, 'utf8');
  const pricing = retrievePricingFromPath(filePath);
  // Most files have no `custom`: they are not parsed a second time.
  if (!/^custom\s*:/m.test(original)) return pricing;
  const custom = customOf(original);
  if (!custom) return pricing;
  const rewritten = fs.readFileSync(filePath, 'utf8');
  if (rewritten !== original && !customOf(rewritten)) {
    fs.writeFileSync(filePath, `${rewritten.replace(/\s*$/, '\n')}${yaml.dump({ custom }, { lineWidth: -1 })}`, 'utf8');
  }
  return { ...pricing, custom };
}
