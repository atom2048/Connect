---
version: alpha
name: Connect Design System
description: Lightweight social UI system for Connect, balancing X-style density, Threads-style conversation, Instagram media polish, and Discord-like presence. Direct messaging and hashtag-trend surfaces are retired; legacy references below are historical only.
colors:
  primary: "#005fc7"
  secondary: "#465e7d"
  tertiary: "#525869"
  neutral: "#f5f5f7"
  surface: "#ffffff"
  on-surface: "#1d1d1f"
  muted: "#50545d"
  border: "#c6c9d1"
  error: "#b3261e"
  success: "#166534"
  warning: "#92400e"
  connect-brand-white: "#f5f5f7"
  connect-brand-black: "#1d1d1f"
  connect-brand-gray: "#aaaaaa"
  connect-brand-blue: "#007aff"
  md-primary: "#005fc7"
  md-on-primary: "#ffffff"
  md-primary-container: "#d7e7ff"
  md-on-primary-container: "#001b3e"
  md-secondary: "#465e7d"
  md-on-secondary: "#ffffff"
  md-secondary-container: "#d7e6fb"
  md-on-secondary-container: "#102b47"
  md-tertiary: "#525869"
  md-on-tertiary: "#ffffff"
  md-tertiary-container: "#e4e7f4"
  md-on-tertiary-container: "#191e2d"
  md-on-surface-variant: "#50545d"
  md-surface-container-lowest: "#ffffff"
  md-surface-container-low: "#f0f1f5"
  md-surface-container: "#ebedf2"
  md-surface-container-high: "#e4e7ed"
  md-surface-container-highest: "#dce0e8"
  md-outline: "#747782"
  md-outline-variant: "#c6c9d1"
  md-inverse-surface: "#303034"
  md-inverse-on-surface: "#f3f0f5"
  md-error: "#b3261e"
  md-on-error: "#ffffff"
  md-error-container: "#f9dedc"
  md-on-error-container: "#410e0b"
  md-shadow: "#000000"
  md-scrim: "#000000"
  md-primary-dark: "#aacaff"
  md-on-primary-dark: "#002f63"
  md-primary-container-dark: "#00458e"
  md-on-primary-container-dark: "#d7e7ff"
  md-secondary-dark: "#b5c9e7"
  md-on-secondary-dark: "#213650"
  md-secondary-container-dark: "#364c68"
  md-on-secondary-container-dark: "#d7e6fb"
  md-tertiary-dark: "#c5c9db"
  md-on-tertiary-dark: "#2c3141"
  md-tertiary-container-dark: "#424758"
  md-on-tertiary-container-dark: "#e4e7f4"
  md-on-surface-dark: "#eeedf1"
  md-surface-container-lowest-dark: "#18181a"
  md-surface-container-low-dark: "#232327"
  md-surface-container-dark: "#29292d"
  md-surface-container-high-dark: "#313137"
  md-surface-container-highest-dark: "#3a3a41"
  md-outline-dark: "#9698a1"
  md-outline-variant-dark: "#4a4d55"
  md-inverse-surface-dark: "#e5e2e7"
  md-inverse-on-surface-dark: "#303034"
  md-error-dark: "#ffb4ab"
  md-on-error-dark: "#690005"
  md-error-container-dark: "#93000a"
  md-on-error-container-dark: "#ffdad6"
typography:
  headline-lg:
    fontFamily: Noto Sans JP
    fontSize: 28px
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: 0px
  headline-md:
    fontFamily: Noto Sans JP
    fontSize: 22px
    fontWeight: 800
    lineHeight: 1.3
    letterSpacing: 0px
  body-md:
    fontFamily: Noto Sans JP
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
  body-sm:
    fontFamily: Noto Sans JP
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: 0px
  label-md:
    fontFamily: Noto Sans JP
    fontSize: 13px
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: 0px
rounded:
  sm: 10px
  md: 16px
  lg: 20px
  xl: 24px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  xxl: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.full}"
    padding: 12px
  button-secondary:
    backgroundColor: "#f8fafc"
    textColor: "{colors.secondary}"
    rounded: "{rounded.full}"
    padding: 12px
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: 16px
  input:
    backgroundColor: "#f8fafc"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.sm}"
    padding: 12px
  badge:
    backgroundColor: "#eff6ff"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
    padding: 8px
  app-canvas:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.on-surface}"
  metadata:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
  divider:
    backgroundColor: "{colors.border}"
    height: 1px
  destructive-action:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.error}"
    rounded: "{rounded.full}"
    padding: 12px
  success-badge:
    backgroundColor: "#dcfce7"
    textColor: "{colors.success}"
    rounded: "{rounded.full}"
    padding: 8px
  warning-badge:
    backgroundColor: "#fef3c7"
    textColor: "{colors.warning}"
    rounded: "{rounded.full}"
    padding: 8px
---

# Connect Design System

## Overview

Connect is a lightweight social app. The UI should feel like a practical middle point between X, Threads, Instagram and Discord: dense enough to browse quickly, calm enough for conversation, and polished enough for image/video posts.

The product should feel modern, readable, and socially alive. Avoid large decorative gradients, vague icon-only controls, inconsistent card spacing, and student-project style one-off styling.

## Colors

The fixed Connect brand uses Soft White #F5F5F7, Deep Black #1D1D1F, Neutral Gray #AAAAAA, and Modern Blue #007AFF. Light and dark themes use distinct Material 3 color roles. Primary labels pair with on-primary. Body text pairs with on-surface or on-surface-variant. Use outline for input boundaries and outline-variant for dividers.

Use surface-container roles to distinguish cards, navigation, and fields. Apply an 8% on-color layer on hover and a 12% layer on press for filled primary actions. Use error and on-error for destructive actions.

The shell and post actions use local Material Symbols Outlined SVG paths. Give icon-only buttons a localized accessible name and hide decorative SVGs from assistive technology. Existing reaction and post content can include emoji.

## Typography

Use Noto Sans JP throughout. The app should not feel like a marketing landing page; post text and conversations are the core. Keep letter spacing at `0px`. Use weight and spacing for hierarchy, not oversized type.

- **headline-lg:** page titles and profile names.
- **headline-md:** modal titles and section headers.
- **body-md:** posts, comments and descriptions; legacy DM text is not a current UI surface.
- **body-sm:** supporting labels and secondary text.
- **label-md:** buttons, tabs, badges and compact controls.

## Layout

Use a 4px-based spacing scale. Feed-like screens should stay readable at a max width around 640px. The persistent five-tab bottom navigation remains visible on mobile, tablet and desktop.

- `xs` is for icon/text gaps.
- `sm` is for compact control gaps.
- `md` is for row-level grouping.
- `lg` is the default card padding.
- `xl` separates panels.
- `xxl` is reserved for larger page rhythm.

## Elevation & Depth

Depth is subtle. Repeated cards use borders plus soft shadows. Floating surfaces such as modals, call panels and post composer overlays can use stronger shadows. Avoid heavy, dark card shadows on normal feed items.

## Shapes

Cards use `rounded.md`. Inputs and media use `rounded.sm`. Large profile/modals can use `rounded.lg` or `rounded.xl`. Buttons, tabs, badges and navigation active states use `rounded.full`.

## Components

### Header

Sticky, compact, translucent and readable. Header actions should look like coherent controls, not unrelated icon chips.

### Bottom Navigation

The five navigation tabs are persistent across mobile, tablet and desktop. Active state must be visible through color, weight and a soft background, not color alone.

### Post Card

Post cards use a consistent surface, border, radius and shadow. Author row, body, media and action row should be visually distinct. Public visibility badges are hidden in feed cards and shown on detail pages.
Content with explicit `contentType` metadata is grouped as user content, news, advertising, or system imagery. Sponsored flags always render an `広告 / PR` badge. Untagged legacy posts remain user content; the UI does not guess a category from image appearance or body wording.

### Composer

The composer should feel light. Empty composer states stay compact; full post creation can expand into a focused composer. Upload and error states use inline feedback.

### Buttons

Primary buttons use the primary gradient. Secondary buttons are surface buttons with a border. Destructive buttons use danger color and require confirmation where applicable.

### Inputs

Inputs use a soft background, visible border and clear focus ring. Textareas should avoid unnecessary scrollbars and preserve typed content.
Search placeholders end with one Japanese ellipsis character (`…`, U+2026) throughout the app.

### Tabs and Badges

Tabs use compact segmented controls. Badges are small, high-signal labels. Avoid repeating obvious labels such as "全体公開" in dense feed cards.

### Empty States

Empty states should be compact and actionable. Use one icon, one clear line, and one optional action.

## Do's and Don'ts

Do keep feed density high enough that posts appear quickly after opening home.
Do use `primary` and the gradient only for active or primary actions.
Do keep profile, friends, notifications and settings surfaces visually consistent.
Do preserve existing Firebase, routing, auth, post, notification, and QR behavior. DM routes/data remain only as explicitly documented legacy compatibility paths.

Don't add decorative blobs, oversized cards or unrelated color palettes.
Don't use one-off margins, radii or shadows when an existing token fits.
Don't hide focus states or reduce tap targets below comfortable mobile use.
Don't let bottom navigation cover the last content item.


