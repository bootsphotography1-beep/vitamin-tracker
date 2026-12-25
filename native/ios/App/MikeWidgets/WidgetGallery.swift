import Foundation

/// What each widget is called in Apple's gallery, and the page it opens. Apple has no nutrition or training category for an app's widgets: the gallery
/// lists them in the order of MikeWidgetsBundle and shows this name and this line. So the kind of widget is the first word of its name.
struct WidgetGallery {
    let kind: String
    let name: String
    let about: String
    let url: String

    static let today = WidgetGallery(kind: "MikeToday", name: "Nutrition: Today", about: "Calories you have eaten, with protein, carbs and fat", url: "mike://today")
    static let macros = WidgetGallery(kind: "MikeMacros", name: "Nutrition: Macros", about: "Protein, carbs and fat against your goals", url: "mike://macros")
    static let vitamins = WidgetGallery(kind: "MikeVitamins", name: "Nutrition: Vitamins", about: "Your score, vitamins, minerals and electrolytes today", url: "mike://micros")
    static let water = WidgetGallery(kind: "MikeWater", name: "Nutrition: Water", about: "Log water with one tap", url: "mike://today")
    static let week = WidgetGallery(kind: "MikeWeek", name: "Training: Week", about: "The days you trained, with volume, sets and records", url: "mike://train?page=stats")
    static let muscles = WidgetGallery(kind: "MikeMuscles", name: "Training: Muscles", about: "The muscles you worked this week", url: "mike://train?page=muscles")
    static let start = WidgetGallery(kind: "MikeStartWorkout", name: "Training: Start workout", about: "Opens the page where you start a workout", url: "mike://train?page=start")
    static let numbers = WidgetGallery(kind: "MikeTrainingNumbers", name: "Training: Numbers", about: "Volume for each day, with sets and records", url: "mike://train?page=stats")
}
