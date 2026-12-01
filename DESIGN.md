# QueueLess Design System

Mode: **Operate** for staff surfaces, **Read/Operate** for the customer token page, restrained **Persuade** for the landing page.

## Identity

World: **ticket hall**. A paper ticket (rounded stub, perforated tear line) is the
brand shape: logo, sign-in form, customer token. The landing page shows a dark
departure-style board of the tokens being served right now. Keep these; they are
what separates QueueLess from a generic admin app.

## Principles

- The interface is a tool used at a front desk, often on a tablet, often while talking to someone. Scan in one glance, act in one tap.
- Colour carries meaning, not decoration. Teal = the primary action or "your turn". Amber = attention/paused. Red = destructive/closed.
- Numbers are the product. Token codes, counts and times use tabular figures and Geist Mono.

## Tokens

| Token | Value | Use |
|---|---|---|
| `canvas` | `#FAFAF9` | App background |
| `surface` | `#FFFFFF` | Panels, tables |
| `subtle` | `#F4F4F2` | Hover rows, inset areas |
| `line` | `#E7E6E3` | 1px borders |
| `line-strong` | `#D6D4CF` | Inputs, dividers that must read |
| `ink` | `#111111` | Primary text |
| `ink-2` | `#52524E` | Secondary text (7.4:1 on canvas) |
| `ink-3` | `#76756F` | Tertiary/meta (4.6:1) |
| `accent` | `#0F766E` | Primary actions, live state (teal-700) |
| `accent-ink` | `#0B5D57` | Accent hover/pressed |
| `accent-wash` | `#E6F2F0` | Selected row, "your turn" background |
| `warn` | `#B45309` / wash `#FBF3E6` | Paused, approaching |
| `danger` | `#B91C1C` / wash `#FBEBEB` | Closed, cancel, errors |

Radius: 6px controls, 8px panels. No pill cards. Shadows only on overlays (menus, dialogs): `0 8px 24px -8px rgb(0 0 0 / .12), 0 2px 4px rgb(0 0 0 / .04)`.

Spacing: 4px base. Common steps 4 / 8 / 12 / 16 / 24 / 32 / 48.

## Type

Geist Variable (UI), Geist Mono (token codes, metrics, timestamps).

| Role | Size / line / weight |
|---|---|
| Page title | 20/28, 600, -0.01em |
| Section title | 14/20, 600 |
| Body | 14/20, 400 |
| Meta | 12/16, 500 |
| Token display (counter) | 96px mono, 600, -0.03em |
| Token display (customer) | 64px mono, 600 |

## Components

- **Sidebar**: 232px, canvas background, 1px right border, text nav with 16px Lucide icons; active item = surface background + ink text + 1px line.
- **Buttons**: primary (accent fill, white text), secondary (surface, line-strong border), ghost, danger. Height 32 (sm) / 36 (md) / 48 (counter, touch).
- **Tables**: no zebra; 1px row dividers; 44px rows; numeric columns right-aligned mono.
- **Status indicator**: 6px dot + label, never a coloured pill background except "Your turn".
- **Charts**: hand-built SVG bars, single accent hue, hover readout, axis labels in ink-3, no gridline noise beyond 3 baselines.

## Motion

One authored moment: when a customer's token is called, the token panel fills with accent-wash and the code scales 0.96→1 with a 320ms exponential ease-out. Elsewhere, 120ms colour transitions only. `prefers-reduced-motion` removes the scale.

## States

Every data view designs: loading (skeleton rows matching final layout), empty (one sentence + the single action that fixes it), error (what failed + retry), offline (banner, polling paused, auto-resume), success (inline confirmation, no toasts stacking).
