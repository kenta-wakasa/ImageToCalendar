import Foundation

/// OCR で得たテキスト行から、イベントのタイトル・日時・場所を推定する。
/// すべてローカルで完結し、外部 API は使用しない。
enum EventParser {

    static func parse(lines: [String], referenceDate: Date = .now) -> ExtractedEvent {
        var event = ExtractedEvent()
        let fullText = lines.joined(separator: "\n")
        event.details = fullText

        let calendar = Calendar(identifier: .gregorian)

        // --- 日付の抽出 ---
        var dateComponents: DateComponents?
        for line in lines {
            if let found = extractDate(from: line) {
                dateComponents = found
                break
            }
        }

        // --- 時刻の抽出(開始・終了) ---
        var startTime: (hour: Int, minute: Int)?
        var endTime: (hour: Int, minute: Int)?
        for line in lines {
            let times = extractTimes(from: line)
            if !times.isEmpty {
                startTime = times.first
                if times.count >= 2 { endTime = times[1] }
                break
            }
        }

        // フォールバック: NSDataDetector(英語表記や複合表記に強い)
        if dateComponents == nil {
            if let detected = detectDateWithDataDetector(in: fullText) {
                var components = calendar.dateComponents([.year, .month, .day], from: detected.date)
                components.calendar = nil
                dateComponents = components
                if detected.hasTime, startTime == nil {
                    let time = calendar.dateComponents([.hour, .minute], from: detected.date)
                    startTime = (time.hour ?? 0, time.minute ?? 0)
                }
            }
        }

        // --- 日付 + 時刻を合成 ---
        let hadExplicitYear = dateComponents?.year != nil
        if var components = dateComponents {
            if components.year == nil {
                components.year = calendar.component(.year, from: referenceDate)
            }
            if let start = startTime {
                components.hour = start.hour
                components.minute = start.minute
                event.isAllDay = false
            } else {
                components.hour = 0
                components.minute = 0
                event.isAllDay = true
            }

            if var date = calendar.date(from: components) {
                // 年の記載がなく過去日になる場合は翌年と解釈する
                if !hadExplicitYear,
                   let yesterday = calendar.date(byAdding: .day, value: -1, to: referenceDate),
                   date < yesterday {
                    date = calendar.date(byAdding: .year, value: 1, to: date) ?? date
                }
                event.startDate = date
                if let end = endTime {
                    var endComponents = calendar.dateComponents([.year, .month, .day], from: date)
                    endComponents.hour = end.hour
                    endComponents.minute = end.minute
                    if let endDate = calendar.date(from: endComponents), endDate > date {
                        event.endDate = endDate
                    } else {
                        event.endDate = date.addingTimeInterval(3600)
                    }
                } else {
                    event.endDate = date.addingTimeInterval(event.isAllDay ? 0 : 3600)
                }
            }
        } else {
            // 日付がまったく見つからない場合は明日の同時刻を仮置き
            event.startDate = calendar.date(byAdding: .day, value: 1, to: referenceDate) ?? referenceDate
            event.endDate = event.startDate.addingTimeInterval(3600)
        }

        // --- タイトルの推定 ---
        event.title = guessTitle(from: lines)

        // --- 場所の抽出 ---
        event.location = extractLocation(from: lines)

        return event
    }

    // MARK: - 日付

    private static func extractDate(from text: String) -> DateComponents? {
        // 例: 2026年7月9日
        if let match = firstMatch(#"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?"#, in: text) {
            return DateComponents(year: Int(match[1]), month: Int(match[2]), day: Int(match[3]))
        }
        // 例: 7月9日
        if let match = firstMatch(#"(\d{1,2})\s*月\s*(\d{1,2})\s*日"#, in: text) {
            return DateComponents(month: Int(match[1]), day: Int(match[2]))
        }
        // 例: 2026/7/9, 2026-7-9
        if let match = firstMatch(#"(\d{4})[/\-\.](\d{1,2})[/\-\.](\d{1,2})"#, in: text) {
            return DateComponents(year: Int(match[1]), month: Int(match[2]), day: Int(match[3]))
        }
        // 例: 7/9 (土)
        if let match = firstMatch(#"(?<![\d/])(\d{1,2})/(\d{1,2})(?![\d/])"#, in: text),
           let month = Int(match[1]), let day = Int(match[2]),
           (1...12).contains(month), (1...31).contains(day) {
            return DateComponents(month: month, day: day)
        }
        return nil
    }

    // MARK: - 時刻

    /// "18:00〜20:00"、"18時30分"、"開場17:30 開演18:00" などから時刻を抽出。
    private static func extractTimes(from text: String) -> [(hour: Int, minute: Int)] {
        var results: [(hour: Int, minute: Int)] = []

        // H:mm 形式
        for match in allMatches(#"(\d{1,2}):(\d{2})"#, in: text) {
            if let hour = Int(match[1]), let minute = Int(match[2]),
               (0...23).contains(hour), (0...59).contains(minute) {
                results.append((hour, minute))
            }
        }
        // H時mm分 / H時 形式
        if results.isEmpty {
            for match in allMatches(#"(\d{1,2})\s*時(?:\s*(\d{1,2})\s*分)?"#, in: text) {
                if let hour = Int(match[1]), (0...23).contains(hour) {
                    let minute = Int(match[2]) ?? 0
                    results.append((hour, minute))
                }
            }
        }
        return results
    }

    private static func detectDateWithDataDetector(in text: String) -> (date: Date, hasTime: Bool)? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue) else {
            return nil
        }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = detector.firstMatch(in: text, options: [], range: range),
              let date = match.date else {
            return nil
        }
        // NSDataDetector は時刻不明時に 12:00 を返すため、正午ちょうどは時刻なしとみなす
        let components = Calendar.current.dateComponents([.hour, .minute], from: date)
        let hasTime = !(components.hour == 12 && components.minute == 0)
        return (date, hasTime)
    }

    // MARK: - タイトル

    private static func guessTitle(from lines: [String]) -> String {
        // 日付・時刻だけの行や場所の行を除き、先頭に近い「見出しらしい」行を選ぶ
        let locationKeywords = ["場所", "会場", "開催地", "所在地", "Venue", "Place"]
        let candidates = lines.prefix(6).filter { line in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.count >= 3 else { return false }
            guard !isMostlyDateTime(trimmed) else { return false }
            guard !locationKeywords.contains(where: { trimmed.contains($0) }) else { return false }
            let letters = trimmed.unicodeScalars.filter {
                CharacterSet.alphanumerics.contains($0) || $0.properties.isIdeographic
            }
            return letters.count >= 3
        }
        return candidates.first?
            .trimmingCharacters(in: .whitespaces) ?? (lines.first ?? "")
    }

    private static func isMostlyDateTime(_ text: String) -> Bool {
        let stripped = text.replacingOccurrences(
            of: #"[\d年月日時分:/\-\.\s〜~()（）曜日月火水木金土日祝amAMpmPM]"#,
            with: "",
            options: .regularExpression
        )
        return stripped.count <= 1
    }

    // MARK: - 場所

    private static func extractLocation(from lines: [String]) -> String {
        let keywords = ["場所", "会場", "開催地", "所在地", "Venue", "Place"]
        for line in lines {
            for keyword in keywords {
                if let range = line.range(of: keyword) {
                    let value = line[range.upperBound...]
                        .trimmingCharacters(in: CharacterSet(charactersIn: ":： 　|"))
                    if !value.isEmpty { return value }
                }
            }
        }
        // 施設名らしい語尾を持つ行
        let facilitySuffixes = ["ホール", "会館", "センター", "公園", "体育館", "スタジアム", "劇場", "会議室", "キャンパス"]
        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if facilitySuffixes.contains(where: { trimmed.hasSuffix($0) }), trimmed.count <= 30 {
                return trimmed
            }
        }
        return ""
    }

    // MARK: - 正規表現ヘルパー

    /// マッチ全体とキャプチャグループを [String] で返す(添字 0 が全体、不一致グループは空文字)。
    private static func firstMatch(_ pattern: String, in text: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, options: [], range: range) else { return nil }
        return captures(from: match, in: text)
    }

    private static func allMatches(_ pattern: String, in text: String) -> [[String]] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let range = NSRange(text.startIndex..., in: text)
        return regex.matches(in: text, options: [], range: range).map { captures(from: $0, in: text) }
    }

    private static func captures(from match: NSTextCheckingResult, in text: String) -> [String] {
        (0..<match.numberOfRanges).map { index in
            guard let range = Range(match.range(at: index), in: text) else { return "" }
            return String(text[range])
        }
    }
}
