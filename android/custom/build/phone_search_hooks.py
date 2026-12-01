"""Reuse the upstream search request verbatim for independent phone pagers."""
import re


def apply_phone_search_hooks(app):
    start = app.index('  var searchPager = (function () {')
    match = re.search(r'      request: (function \(params, signal\) \{[^\n]+\}),', app[start:])
    if not match:
        raise RuntimeError('Upstream search request signature changed')
    request = match.group(1)
    pos = start + match.start()
    app = app[:pos] + '      request: customSearchRequest,' + app[start + match.end():]
    return app[:start] + '  var customSearchRequest = ' + request + ';\n' + app[start:]
