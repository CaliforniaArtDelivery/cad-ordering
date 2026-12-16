# Order form URL prefill

Links from californiaartdelivery.com city pages can open the main order form (`/`) with the city and service already filled in. Paloma’s page (`/palomas`) does not read these params.

The customer can change either value. Once applied, they are saved with the rest of the draft and stay filled as the customer moves through the steps.

## `city`

A lowercase slug. Hyphens stand for spaces (`newport-beach`, `la-jolla`, `san-francisco`).

It fills the **City** field on the delivery address (`dropoff.city`). That is the “Where are we delivering?” city, the install address when the service is install only, and the destination city for shipping. The pickup city is left blank: a city page means “come to this city,” and the pickup is often a different gallery or warehouse.

| Slug | City shown |
| --- | --- |
| `irvine` | Irvine |
| `newport-beach` | Newport Beach |
| `la-jolla` | La Jolla |
| `rancho-santa-fe` | Rancho Santa Fe |
| `san-francisco` | San Francisco |
| `los-angeles` | Los Angeles |
| `carmel-by-the-sea` | Carmel-by-the-Sea |
| `corona-del-mar` | Corona del Mar |
| `st-helena` | St. Helena |
| `saint-helena` | St. Helena |
| any other `a-z`, `0-9`, and single hyphens | Title Case (`palm-springs` → Palm Springs). `by`, `the`, `of`, `del`, `de`, `da`, and `and` stay lowercase after the first word. A word `st` becomes `St.` |

Anything else is ignored: empty, longer than 80 characters, or any character that is not a letter, number, hyphen, or space. The form still loads.

An empty city is filled. A city the customer already typed is not replaced.

## `service`

| Param value | Form service |
| --- | --- |
| `delivery` | Pickup + Delivery (`pickup_delivery`) |
| `pickup_delivery`, `pickup-delivery` | Pickup + Delivery |
| `installation` | Install only (`install_only`) |
| `install_only`, `install-only` | Install only |
| `delivery-installation` | Pickup, Delivery + Install (`delivery_install`) |
| `delivery-and-installation` | Pickup, Delivery + Install |
| `delivery_install`, `delivery-install` | Pickup, Delivery + Install |
| `crating` | Shipping (`crating_shipping`) |
| `shipping` | Shipping |
| `crating-shipping` | Shipping |
| `crating_shipping` | Shipping |

Matching ignores case. Any other value, including the old delivery-only and pickup-only keys, is ignored. A service the customer already chose is not replaced.

## Not used

`utm_*` is not copied onto the order. The order has no free-form source field. “How did you hear about us?” is a fixed list, and the abandoned-cart `src` tag is only the existing `?src=` param.
