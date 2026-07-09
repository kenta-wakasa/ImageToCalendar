import Foundation

/// OCR 結果から抽出したイベント情報。
struct ExtractedEvent {
    var title: String = ""
    var startDate: Date = .now
    var endDate: Date = .now.addingTimeInterval(3600)
    var isAllDay: Bool = false
    var location: String = ""
    var details: String = ""

    /// Google カレンダーの予定作成テンプレート URL。
    /// アカウント連携不要で、Google カレンダーアプリ / Web が
    /// 内容が入力済みの予定作成画面を開く。
    var googleCalendarURL: URL? {
        var components = URLComponents(string: "https://calendar.google.com/calendar/render")!

        // 端末が和暦設定でもグレゴリオ暦の年で出力する
        func gregorianFormatter(_ format: String) -> DateFormatter {
            let formatter = DateFormatter()
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = .current
            formatter.dateFormat = format
            return formatter
        }

        let dates: String
        if isAllDay {
            let formatter = gregorianFormatter("yyyyMMdd")
            // 終日イベントの終了日は排他的(翌日)指定
            let endExclusive = Calendar.current.date(byAdding: .day, value: 1, to: startDate) ?? startDate
            dates = "\(formatter.string(from: startDate))/\(formatter.string(from: endExclusive))"
        } else {
            let formatter = gregorianFormatter("yyyyMMdd'T'HHmmss")
            let end = endDate > startDate ? endDate : startDate.addingTimeInterval(3600)
            dates = "\(formatter.string(from: startDate))/\(formatter.string(from: end))"
        }

        components.queryItems = [
            URLQueryItem(name: "action", value: "TEMPLATE"),
            URLQueryItem(name: "text", value: title.isEmpty ? "無題の予定" : title),
            URLQueryItem(name: "dates", value: dates),
            URLQueryItem(name: "ctz", value: TimeZone.current.identifier),
            URLQueryItem(name: "location", value: location),
            URLQueryItem(name: "details", value: details),
        ]
        return components.url
    }
}
