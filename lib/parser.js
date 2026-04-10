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

        elements.forEach(p => {
            const begin = this.parseTime(p.getAttribute("begin") || p.getAttribute("tt:begin"));
            const end = this.parseTime(p.getAttribute("end") || p.getAttribute("tt:end"));

            const text = this.extractTextWithSpacing(p);

            if (!isNaN(begin) && !isNaN(end)) {
                cues.push({
                    start: begin,
                    end: end,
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
