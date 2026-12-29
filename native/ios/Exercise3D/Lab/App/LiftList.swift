import MikeExercise3D
import SwiftUI

struct LiftList: View {
  let options: LabOptions
  @State private var path: [Lift] = []
  @State private var showsNotices = false
  private let lifts: Result<[Lift], any Error> = Result { try LiftLibrary.bundled.lifts() }

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        switch lifts {
        case .success(let lifts):
          List(lifts) { lift in
            NavigationLink(value: lift) {
              VStack(alignment: .leading, spacing: 4) {
                Text(lift.name).font(.body.weight(.medium)).foregroundStyle(Color.ink)
                Text(lift.muscles.prefix(3).map(\.name).formatted(.list(type: .and)))
                  .font(.subheadline).foregroundStyle(Color.quiet)
              }
              .padding(.vertical, 4)
            }
            .listRowBackground(Color.card)
          }
          .scrollContentBackground(.hidden)
        case .failure:
          ContentUnavailableView("The lifts did not load", systemImage: "exclamationmark.triangle",
                                 description: Text("Reinstall the lab app to restore its files."))
        }
      }
      .background(Color.canvas)
      .navigationTitle("Lifts")
      .toolbar {
        Button("Licences", systemImage: "info.circle") { showsNotices = true }
      }
      .navigationDestination(for: Lift.self) { LiftScreen(lift: $0, options: options) }
      .sheet(isPresented: $showsNotices) { Notices() }
    }
    .tint(Color.ink)
    .onAppear {
      if path.isEmpty, let id = options.lift, let lift = try? lifts.get().first(where: { $0.id == id }) { path = [lift] }
    }
  }
}

private struct Notices: View {
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        Text((try? LiftLibrary.bundled.notices()) ?? "The licence file is missing.")
          .font(.footnote).foregroundStyle(Color.ink)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(16)
          .textSelection(.enabled)
      }
      .background(Color.canvas)
      .navigationTitle("Licences")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Close") { dismiss() } }
    }
  }
}
