"""iCalendar feeds of the reading schedule (RFC 5545)."""
from datetime import timedelta

VTIMEZONE = """BEGIN:VTIMEZONE
TZID:America/Chicago
BEGIN:DAYLIGHT
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
TZNAME:CDT
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
TZNAME:CST
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
END:VTIMEZONE""".split("\n")


def escape(text):
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line):
    """Fold to 75 octets without splitting a UTF-8 character."""
    out, size = [], 0
    for ch in line:
        width = len(ch.encode())
        if size + width > 75:
            out.append("\r\n ")
            size = 1
        out.append(ch)
        size += width
    return "".join(out)


def feed(days, site_url, built, hour=None):
    """days: [(date, piece)]. hour: None for all-day, else the Chicago hour."""
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ericspencer.us//tutor//EN",
        "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Daily Tutor",
        "X-WR-TIMEZONE:America/Chicago", "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
        "X-PUBLISHED-TTL:PT12H",
    ]
    if hour is not None:
        lines += VTIMEZONE
    for day, piece in days:
        page = f"{site_url}#{day.isoformat()}"
        lines += ["BEGIN:VEVENT", f"UID:{day.isoformat()}.tutor@ericspencer.us", f"DTSTAMP:{built:%Y%m%d}T000000Z"]
        if hour is None:
            lines += [f"DTSTART;VALUE=DATE:{day:%Y%m%d}", f"DTEND;VALUE=DATE:{day + timedelta(days=1):%Y%m%d}"]
        else:
            lines += [f"DTSTART;TZID=America/Chicago:{day:%Y%m%d}T{hour:02d}0000",
                      f"DURATION:PT{max(piece['minutes'], 10)}M"]
        lines += [
            "SUMMARY:" + escape(f"{piece['title']} · {piece['minutes']} min"),
            "DESCRIPTION:" + escape(f"{piece['author']}, {piece['year']}\n\n{piece.get('why') or '“' + piece['quote'] + '”'}\n\n{page}"),
            "URL:" + page, "TRANSP:TRANSPARENT", "END:VEVENT",
        ]
    lines.append("END:VCALENDAR")
    return "\r\n".join(fold(line) for line in lines) + "\r\n"
