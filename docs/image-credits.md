# Image credits

Every photograph in `glowora-frontend/img/` comes from [Pexels](https://www.pexels.com)
and is used under the [Pexels License](https://www.pexels.com/license/): free for
commercial use, no attribution required, and modification allowed. Attribution is
not obliged, so this file exists to record where each file came from rather than
to satisfy a licence condition.

Each file was downloaded, cropped to the ratio the stylesheet expects and saved as
WebP. No other change was made to them.

## Products

| File | Used for | Source | Licence |
|------|----------|--------|---------|
| `face-cleanser.webp` | Face Cleanser | [Pexels photo 8054407](https://www.pexels.com/photo/white-and-black-pump-bottle-8054407/) | Pexels License |
| `hydration-cream.webp` | Hydration Cream | [Pexels photo 19644201](https://www.pexels.com/photo/close-up-of-a-jar-of-cream-19644201/) | Pexels License |
| `sunscreen.webp` | Sunscreen | [Pexels photo 13779258](https://www.pexels.com/photo/flat-lay-photography-of-a-beauty-product-13779258/) | Pexels License |
| `vitamin-c-serum.webp` | Vitamin C Serum | [Pexels photo 8054400](https://www.pexels.com/photo/clear-brown-glass-bottle-with-liquid-8054400/) | Pexels License |
| `lip-color.webp` | Lip Color | [Pexels photo 7256093](https://www.pexels.com/photo/lipsticks-on-white-background-7256093/) | Pexels License |
| `matte-foundation.webp` | Matte Foundation | [Pexels photo 7256092](https://www.pexels.com/photo/close-up-shot-of-cosmetic-products-on-a-white-surface-7256092/) | Pexels License |
| `argan-hair-oil.webp` | Argan Hair Oil | [Pexels photo 8054327](https://www.pexels.com/photo/close-up-of-a-bottle-a-rock-and-a-dropper-8054327/) | Pexels License |
| `body-lotion.webp` | Body Lotion | [Pexels photo 11159164](https://www.pexels.com/photo/white-body-balm-bottle-with-pump-leaning-against-pink-wall-11159164/) | Pexels License |

## Home hero

| File | Used for | Source | Licence |
|------|----------|--------|---------|
| `hero.webp` | Home page hero | [Pexels photo 7691165](https://www.pexels.com/photo/close-up-shot-of-skincare-products-7691165/) | Pexels License |

## Category tiles

| File | Used for | Source | Licence |
|------|----------|--------|---------|
| `cat-skincare.webp` | Skincare | [Pexels photo 7691112](https://www.pexels.com/photo/close-up-shot-of-skincare-products-7691112/) | Pexels License |
| `cat-makeup.webp` | Makeup | [Pexels photo 7290611](https://www.pexels.com/photo/flat-lay-photography-of-makeup-tools-on-white-surface-7290611/) | Pexels License |
| `cat-haircare.webp` | Haircare | [Pexels photo 7428095](https://www.pexels.com/photo/close-up-shot-of-hair-oil-product-7428095/) | Pexels License |
| `cat-bodycare.webp` | Body Care | [Pexels photo 7691109](https://www.pexels.com/photo/close-up-shot-of-skincare-products-7691109/) | Pexels License |

## How these were chosen

Candidates were rejected if they showed a brand name or logo, a recognisable face,
or a product that did not match the slot. Brand packaging is common in stock
photography and the captions rarely mention it, so every image was looked at
before it was accepted rather than being taken on the strength of its caption.

## Where these live, and the .svg files they replaced

These thirteen are the site's own photography, so they sit in
`glowora-frontend/img/`,
which is committed. `glowora-frontend/uploads/` is for whatever an admin uploads at
runtime and is deliberately left out of version control; putting these there
would have meant a fresh checkout or a new deploy coming up with every product
image missing.

`glowora-frontend/uploads/*.svg` are the original seeded initials tiles. No product page
shows them any more, but they are kept because an order line stores the image
path that was current when the order was placed, and deleting them would leave
those past orders with broken images.
