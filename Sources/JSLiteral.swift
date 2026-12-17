import Foundation

// Safe JavaScript literals.
enum JS {
    static func string(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s], options: [.fragmentsAllowed])
        let array = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(array.dropFirst().dropLast())
    }

    static func array(_ items: [String]) -> String {
        let data = try? JSONSerialization.data(withJSONObject: items)
        return data.flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    }
}
