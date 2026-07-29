# Custom Tranzila checkout template

`template.html` is the branded design for the Tranzila hosted payment form —
the equivalent of the newGC.ai example (custom fonts, gradient button, rounded
fields, labels above inputs).

## Why this is a separate deliverable, not a code change

The card form renders **inside a cross-origin iframe served from
`direct.tranzila.com`**. Our app cannot style it with CSS — the browser blocks
reaching into another origin's document. The only supported way to rebrand it
is Tranzila's custom-template process:

1. **Extract** the HTML source your terminal's iframe actually serves
   (`https://direct.tranzila.com/<terminal>/iframenew.php`). Do this per
   terminal — the markup can differ by terminal configuration.
2. **Merge** the styling and structure from `template.html` into that extracted
   source. Preserve every Tranzila field `id` and `name` (see the comment block
   in `template.html`) — Tranzila's own JavaScript binds to them, so renaming or
   restructuring the `<ul>/<li>` breaks the form.
3. **Email** the merged file to your Tranzila support rep for review. They (not
   we) install it against the terminal.
4. **Activate**: once installed, set `TRANZILA_USE_CUSTOM_TEMPLATE=true`. The
   checkout builder then appends `?template=custom` to the iframe URL. Until
   then the flag stays off and Tranzila serves its default form.

## Constraints Tranzila enforces (from their custom_iframe doc)

- XHTML 1.0 Transitional, **UTF-8 with no BOM**, LF line endings.
- CSS, fonts and images must be hosted on **your** server over HTTPS with a
  real (non-self-signed) certificate.
- Custom JavaScript must be **inline** in `<head>`, not linked externally.
- Keep the `<ul>/<li>` structure and all field ids/names.

## ⚠️ Shared-terminal limitation — READ THIS

A custom template is bound to the **terminal**, and **LabelCRM and ChatRemi
currently use the same Tranzila terminal.** A terminal can hold **one** template,
so as things stand these two products would share a single skin — LabelCRM's
form would look like ChatRemi's, or vice-versa.

To give them distinct designs you need **separate terminals** (ask Tranzila to
provision a second one). Chatmen is on its own terminal already, so it is
unaffected.

Each project ships its own `template.html` themed to its brand, but the
shared-terminal reality means only one of LabelCRM/ChatRemi's can go live until
the terminals are split.

## What is already branded without Tranzila

The modal *around* the iframe — header, background, brand colors, the loading
state, the "secure payment" copy — is ours and already matches each system.
This template only changes the card form itself, which is the one surface we
can't reach from code.
