# Nexivail Privacy Policy

**To be confirmed before publication** — operator name, privacy contact email or contact page, public policy URL, and actual effective date. This is the draft policy for the 0.5.0 release candidate.

## Scope and purpose

This policy applies to Nexivail, a Chrome extension. Nexivail processes information on the device to help users identify security and privacy risk signals while browsing and apply local protection rules they choose.

## Information processed

- **Current page** — When you open the popup or recheck the URL, Nexivail briefly reads the current tab address to analyze its structure, hostname, registrable domain, and possible phishing signals. The popup displays the hostname and results. Nexivail does not store full addresses or browsing history.
- **Privacy risk inspection** — When you click the inspection button, Nexivail checks limited form structure, field types, and submission attributes in the current top-level document. It uses details such as submission method, protocol, and normalized destination hostname to determine risk signals. It does not read field values, passwords, cookies, authentication tokens, site storage, or request headers or bodies. Form inspection results are not stored.
- **Local request protection** — Chrome matches requests against blocking rules and exceptions users have enabled. Nexivail does not record per-request events, blocking history, or block counts.
- **Download inspection** — Chrome requests optional downloads permission when you turn on the feature. Clicking the inspection button queries up to ten downloads from the last 24 hours. Incognito entries are excluded from the results returned by Chrome. Nexivail temporarily processes names and local paths, original and final addresses, MIME type, state, Chrome danger codes, and time needed to validate the lookup window. It does not open file contents. It does not store raw metadata or individual inspection results and displays only limited results such as file categories and risk signals.
  Filename extensions also provide guidance on possible AI models, serialized data, and checkpoints. Nexivail does not verify the actual model format, malware in the file, chat templates, or model integrity.

## Local storage and retention

Protection preferences, blocked and allowed hostnames, ad and tracker site exceptions, display preferences, theme, and download inspection preferences are kept in the Chrome profile's local extension storage. Chrome also retains applied dynamic rules in that profile.

Activity logging is off by default. If you enable it, the extension stores only minute-level timestamps, operation and result codes, and internal state needed to manage the log. The log excludes visited hostnames, filenames, original addresses, and inspection details. The limits are 200 entries, seven days, and 32 KiB. Expired entries are pruned during a log read or when saving new records, so physical deletion may be delayed while the extension is idle.

## Deletion and permission withdrawal

Use the Activity view to clear all entries or turn logging off to delete existing entries. You can clear lists in Settings and save the changes. Turning off download inspection in the Protection view requests revocation of the downloads permission. If revocation fails, you can retry it there. Removing the extension from Chrome removes its settings, local activity log, and rules for that profile. Chrome's own download history is managed separately.

## Transfers, advertising, and Limited Use

Nexivail does not transmit processed information to a server, sell it, share it, or provide remote developer access to it. It does not use technology to serve ads or track users. User-selected ad and tracker blocking uses Chrome's local rules.

Nexivail uses information received from Chrome APIs only for the purposes and within the scope disclosed above and handles it in accordance with the Chrome Web Store User Data Policy, including Limited Use. [Chrome Web Store Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

## Changes and contact

When the policy changes, the published policy and effective date will be updated. Material changes to data practices will be disclosed before they apply. Privacy inquiries should go to the official contact listed at the top of this policy before release.
