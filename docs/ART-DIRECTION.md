# Nox: art direction for the ui-redesign pass

One-liner: the refusal sentence is the headline, and every number in it is a physical object you could pick up: a crescent chip for 23:00, a clock chip for 07:00, a red 8h badge against the 11h rule.

Direction: product-as-hero, run as a night-shift control board (designer-brain 3.11 with one borrow from 3.4: mono readouts for the Netlify strip and SQL). Built from docs/theme.md verbatim. Light and dark designed separately.

## References (one job each)
- Hero: Cal.com (cal.com, Fluid's pick). Proportion: centred-left two line display, chips sized to the cap height and set inline in the sentence. Type contrast about 76px display over 18px body (4:1+). Signature move: tactile product objects (photo, clock, booking pill) woven into the headline. Translated as: the server's own refusal sentence rendered with a worker chip, a close-time chip with the crescent, an open-time chip with a live clock face, and a rest badge. Not taking: their photo chip, sign-up CTA pair, logo strip.
- Type and precision: Dash0 (dash0.com). Signature move: the tick-marked oval loop with signal ticks. Translated as: a 24 hour rest dial with 96 quarter-hour ticks where the ticks inside the rest gap light up one by one, then the rule arc shows where 11 hours would end. Not taking: dark default, observability copy.
- Section rhythm: Amie (amie.so). Signature move: a big real app window filling the lower half of the hero so a cold visitor sees the working tool without scrolling. Translated as: one framed "swap check" window under the headline holding the dial, Plain swap app vs Nox, the timeline and the rule control. Not taking: badges, autopilot copy.

## Type (2 families plus mono)
- Display: Cal Sans 400 (OFL, self-hosted from src/fonts), tracking -0.02em, leading 1.04, clamp(38px, 6.2vw, 84px). Used for H1, H2 and big numerals only.
- Text: Inter variable (already shipped). Mono: JetBrains Mono for times, SQL and readouts, tabular nums.

## Tokens
docs/theme.md unchanged. Accent #2447B8 light, #8FB0FF dark, under 5% of pixels (primary button, links, focus). Refusal red, legal green and warning amber for status only. SQL surface dark in both themes. No purple, no gradients, no glow, no blur.

## Motion set-piece
"The night ticks out": on load the rest ticks light from 23:00 to 07:00 (opacity, staggered 14ms), the Plain swap app card says Swap approved at 0.3s, then the Nox verdict stamps in at 1.2s (scale 1.06 to 1 and opacity). Hover lifts chips by 1px, press scales 0.97. Reduced motion shows the finished scene.

## Section order
Floating nav, hero sentence with chips, swap check window, Netlify at work readout, Proof Line band, numbered sections (01 Find a legal swap, 02 SQL, 03 Rest heatmap, 04 Race, 05 Photo import, 06 Refusals, sandbox), claims, footer wordmark.

## Icons
None from a set. Hand drawn SVG marks only (crescent logo, clock face, check, cross).

## Must not look like
Herald v2 (vellum, wax seal, serif), Skald (clay and cream, Fraunces), the warm paper plus serif house habit, the generic SaaS shell (indigo pill, glow, tilted screenshot), or the Round 1 Nox (stacked grey cards, small Inter headline, no hero object).
