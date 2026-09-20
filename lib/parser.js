class EbuTtParser {
    constructor(xmlString) {
        this.xmlString = xmlString;
        this.parser = new DOMParser();
    }

    parse() {
        const xmlDoc = this.parser.parseFromString(this.xmlString, "text/xml");
        const cues = [];

        // EBU-TT / TTML usually has body -> div -> p structure
        const pList = Array.from(xmlDoc.querySelectorAll("p, tt\\:p, ttm\\:p"));

        const elements = pList.length > 0 ? pList : Array.from(xmlDoc.getElementsByTagName("*")).filter(el => el.localName === 'p');

        // Detect potential offset: some EBU‑TT files use absolute timestamps
        // (e.g. begin="10:00:00.000") where the first timestamp is an offset.
        // We'll check the first element's begin and, if it represents a time
        // >= 1 hour (3600s), treat it as a file-level offset and subtract it
        // from all parsed cue times. If it's small (e.g. 0 or a few seconds)
        // we assume no offset.
        let offset = 0;
        if (elements.length > 0) {
            const firstBeginRaw = elements[0].getAttribute("begin") || elements[0].getAttribute("tt:begin");
            const firstBeginParsed = this.parseTime(firstBeginRaw);
            if (!isNaN(firstBeginParsed) && firstBeginParsed >= 3600) {
                offset = firstBeginParsed;
            }
        }

        elements.forEach(p => {
            const rawBegin = p.getAttribute("begin") || p.getAttribute("tt:begin");
            const rawEnd = p.getAttribute("end") || p.getAttribute("tt:end");

            const begin = this.parseTime(rawBegin);
            const end = this.parseTime(rawEnd);

            const text = this.extractTextWithSpacing(p);

            if (!isNaN(begin) && !isNaN(end)) {
                cues.push({
                    start: Math.max(0, begin - offset),
                    end: Math.max(0, end - offset),
                    text: text
                });
            }
        });

        return cues.sort((a, b) => a.start - b.start);
    }

    extractTextWithSpacing(node) {
        let text = "";

        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                const childText = child.textContent || "";
                if (!childText) return;

                if (text && !/\s$/.test(text) && !/^\s/.test(childText)) {
                    text += " ";
                }

                text += childText;
                return;
            }

            if (child.nodeType === Node.ELEMENT_NODE) {
                if (child.localName === "br") {
                    text += " ";
                    return;
                }

                const childText = this.extractTextWithSpacing(child);
                if (!childText) return;

                if (text && !/\s$/.test(text) && !/^\s/.test(childText)) {
                    text += " ";
                }

                text += childText;
            }
        });

        return text.trim().replace(/\s+/g, " ");
    }

    // Parses timestamps like "00:00:10.500" or "10.5s" into seconds
    parseTime(timeStr) {
        if (!timeStr) return NaN;

        // HH:MM:SS.mmm or HH:MM:SS:FF
        if (timeStr.includes(":")) {
            const parts = timeStr.split(":");
            let seconds = 0;
            if (parts.length === 3) {
                seconds += parseInt(parts[0]) * 3600;
                seconds += parseInt(parts[1]) * 60;
                seconds += parseFloat(parts[2].replace(",", ".")); // replace potential comma
            } else if (parts.length === 4) {
                // frames? Let's assume last part is frames and ignore for now or treat as fraction?
                // EBU-TT usually is HH:MM:SS.mmm
                // Some might be HH:MM:SS:FF
                seconds += parseInt(parts[0]) * 3600;
                seconds += parseInt(parts[1]) * 60;
                seconds += parseInt(parts[2]);
                // Ignore frames for simplicity or assume 50fps? 
                // Let's just take the first 3 parts if 4 exist
            }
            return seconds;
        }

        // 10.5s
        if (timeStr.endsWith("s")) {
            return parseFloat(timeStr.slice(0, -1));
        }

        return parseFloat(timeStr);
    }
}
