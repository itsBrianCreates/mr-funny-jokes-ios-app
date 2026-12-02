import SwiftUI

/// The reader's own vote as a small lit face, on a saved joke in the Me tab
struct CompactRatingView: View {
    let rating: Int?

    var body: some View {
        if let rating = rating {
            switch rating {
            case 5:
                FaceIcon(mood: .smile, isFilled: true)
                    .frame(width: 18, height: 18)
            case 1:
                FaceIcon(mood: .frown, isFilled: true)
                    .frame(width: 18, height: 18)
            default:
                EmptyView()
            }
        }
    }
}

#Preview {
    HStack {
        CompactRatingView(rating: 1)
        CompactRatingView(rating: 5)
        CompactRatingView(rating: nil)
    }
    .padding()
}
