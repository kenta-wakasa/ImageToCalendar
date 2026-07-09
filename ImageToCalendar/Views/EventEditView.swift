import SwiftUI

/// OCR 結果の確認・編集と Google カレンダーへの追加。
struct EventEditView: View {
    @State var event: ExtractedEvent
    let image: UIImage?

    @Environment(\.dismiss) private var dismiss
    @State private var showDetails = false

    var body: some View {
        NavigationStack {
            Form {
                if let image {
                    Section {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFill()
                            .frame(maxWidth: .infinity)
                            .frame(height: 140)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }

                Section("予定") {
                    TextField("タイトル", text: $event.title)
                        .font(.headline)

                    Toggle("終日", isOn: $event.isAllDay)

                    DatePicker(
                        "開始",
                        selection: $event.startDate,
                        displayedComponents: event.isAllDay ? [.date] : [.date, .hourAndMinute]
                    )

                    if !event.isAllDay {
                        DatePicker(
                            "終了",
                            selection: $event.endDate,
                            in: event.startDate...,
                            displayedComponents: [.date, .hourAndMinute]
                        )
                    }

                    TextField("場所", text: $event.location)
                }

                Section {
                    DisclosureGroup("読み取ったテキスト", isExpanded: $showDetails) {
                        Text(event.details)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                    }
                } footer: {
                    Text("読み取ったテキストは予定の詳細欄に追加されます。")
                }

                Section {
                    Button(action: addToGoogleCalendar) {
                        HStack {
                            Spacer()
                            Image(systemName: "calendar.badge.plus")
                            Text("Google カレンダーに追加")
                                .fontWeight(.semibold)
                            Spacer()
                        }
                        .padding(.vertical, 6)
                    }
                    .listRowBackground(
                        LinearGradient(colors: [.blue, .indigo],
                                       startPoint: .leading, endPoint: .trailing)
                    )
                    .foregroundStyle(.white)
                }
            }
            .navigationTitle("予定の確認")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("撮り直す") { dismiss() }
                }
            }
        }
        .presentationDragIndicator(.visible)
    }

    private func addToGoogleCalendar() {
        guard let url = event.googleCalendarURL else { return }
        UIApplication.shared.open(url) { success in
            if success { dismiss() }
        }
    }
}

#Preview {
    EventEditView(
        event: ExtractedEvent(
            title: "夏祭り 2026",
            startDate: .now,
            endDate: .now.addingTimeInterval(7200),
            isAllDay: false,
            location: "中央公園",
            details: "夏祭り 2026\n7月20日(月) 18:00〜20:00\n場所: 中央公園"
        ),
        image: nil
    )
}
