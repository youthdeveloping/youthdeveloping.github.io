# Youth Brief

Youth Brief is a mobile-first daily briefing dashboard for the YouthDeveloper site.

## Current first version
- Automatically selects a light theme from 06:00 to 17:59 and a dark theme from 18:00 to 05:59 using the device's local clock.
- Includes a manual theme switch; a manual choice is saved on the device.
- Responsive dashboard shell for weather, calendar, news, and evening recap.
- Login dialog UI is present, but authentication is intentionally not faked: no password is transmitted or stored.

## Next implementation steps
1. Connect a real authentication provider (OAuth or managed email authentication) and configure allowed redirect URLs for the GitHub Pages origin.
2. Add a privacy-conscious city picker and weather source.
3. Add trusted RSS/news sources with publication timestamps and source links.
4. Add calendar integration and user-controlled reminders.
5. Add installable PWA assets and test on Galaxy S22 Ultra.

## Security note
GitHub Pages is static hosting. Real account creation, password verification, session management, and protected user data require a trusted authentication/backend service. Never put a service-role secret or private API key in this repository.
