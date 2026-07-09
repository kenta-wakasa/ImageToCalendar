import SwiftUI
import PhotosUI

struct ContentView: View {
    @StateObject private var camera = CameraService()
    @State private var isProcessing = false
    @State private var extractedEvent: ExtractedEvent?
    @State private var capturedImage: UIImage?
    @State private var photoPickerItem: PhotosPickerItem?
    @State private var errorMessage: String?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if camera.status == .running {
                CameraPreview(session: camera.session)
                    .ignoresSafeArea()
            }

            scanFrameOverlay

            VStack {
                header
                Spacer()
                controls
            }

            if isProcessing {
                processingOverlay
            }
        }
        .onAppear { camera.start() }
        .onDisappear { camera.stop() }
        .onChange(of: photoPickerItem) { _, item in
            guard let item else { return }
            Task { await processPickedPhoto(item) }
        }
        .sheet(item: $extractedEvent) { event in
            EventEditView(event: event, image: capturedImage)
        }
        .alert("読み取りエラー", isPresented: .init(
            get: { errorMessage != nil },
            set: { if !$0 { errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    // MARK: - UI パーツ

    private var header: some View {
        VStack(spacing: 6) {
            Text("Snap2Cal")
                .font(.system(.title2, design: .rounded, weight: .bold))
                .foregroundStyle(.white)
            Text("ポスターや書類を撮影すると\n予定を読み取ってカレンダーに追加できます")
                .font(.caption)
                .multilineTextAlignment(.center)
                .foregroundStyle(.white.opacity(0.7))
        }
        .padding(.top, 12)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 16)
        .background(
            LinearGradient(colors: [.black.opacity(0.6), .clear],
                           startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea(edges: .top)
        )
    }

    private var scanFrameOverlay: some View {
        RoundedRectangle(cornerRadius: 24)
            .strokeBorder(.white.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: [10, 8]))
            .padding(.horizontal, 28)
            .padding(.vertical, 130)
            .allowsHitTesting(false)
    }

    private var controls: some View {
        VStack(spacing: 20) {
            if camera.status == .denied {
                permissionMessage
            }

            HStack {
                // フォトライブラリから選択
                PhotosPicker(selection: $photoPickerItem, matching: .images) {
                    Image(systemName: "photo.on.rectangle")
                        .font(.title2)
                        .foregroundStyle(.white)
                        .frame(width: 52, height: 52)
                        .background(.ultraThinMaterial, in: Circle())
                }

                Spacer()

                // シャッター
                Button(action: capture) {
                    ZStack {
                        Circle()
                            .strokeBorder(.white, lineWidth: 4)
                            .frame(width: 76, height: 76)
                        Circle()
                            .fill(.white)
                            .frame(width: 62, height: 62)
                    }
                }
                .disabled(camera.status != .running || isProcessing)
                .opacity(camera.status == .running ? 1 : 0.4)

                Spacer()

                // レイアウトバランス用のダミー
                Color.clear.frame(width: 52, height: 52)
            }
            .padding(.horizontal, 36)
        }
        .padding(.bottom, 30)
        .background(
            LinearGradient(colors: [.clear, .black.opacity(0.6)],
                           startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea(edges: .bottom)
        )
    }

    private var permissionMessage: some View {
        VStack(spacing: 10) {
            Text("カメラへのアクセスが許可されていません")
                .font(.footnote)
                .foregroundStyle(.white)
            Button("設定を開く") {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            }
            .font(.footnote.bold())
        }
        .padding(14)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
    }

    private var processingOverlay: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea()
            VStack(spacing: 14) {
                ProgressView()
                    .controlSize(.large)
                    .tint(.white)
                Text("テキストを読み取り中…")
                    .font(.subheadline)
                    .foregroundStyle(.white)
            }
            .padding(28)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20))
        }
    }

    // MARK: - 処理

    private func capture() {
        guard !isProcessing else { return }
        isProcessing = true
        camera.capturePhoto { image in
            guard let image else {
                isProcessing = false
                errorMessage = "撮影に失敗しました。もう一度お試しください。"
                return
            }
            Task { await recognize(image) }
        }
    }

    private func processPickedPhoto(_ item: PhotosPickerItem) async {
        isProcessing = true
        defer { photoPickerItem = nil }
        guard let data = try? await item.loadTransferable(type: Data.self),
              let image = UIImage(data: data) else {
            isProcessing = false
            errorMessage = "画像の読み込みに失敗しました。"
            return
        }
        await recognize(image)
    }

    @MainActor
    private func recognize(_ image: UIImage) async {
        do {
            let lines = try await OCRService.recognizeText(in: image)
            isProcessing = false
            guard !lines.isEmpty else {
                errorMessage = "テキストが見つかりませんでした。文字がはっきり写るように撮影してください。"
                return
            }
            capturedImage = image
            extractedEvent = EventParser.parse(lines: lines)
        } catch {
            isProcessing = false
            errorMessage = "読み取りに失敗しました: \(error.localizedDescription)"
        }
    }
}

extension ExtractedEvent: Identifiable {
    var id: String { title + startDate.description }
}

#Preview {
    ContentView()
}
