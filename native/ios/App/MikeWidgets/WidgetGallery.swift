import Foundation

/// What each widget is called in Apple's gallery, and the page it opens. Also the one list of kinds the app reloads.
///
/// Apple has no category for an app's widgets. The gallery shows them one after another in the order of MikeWidgetsBundle, each with this name and
/// this line. So the first word of a name says which group it is in, and the bundle keeps each group together. The line starts with a verb, as
/// Apple asks, and says in plain words what people look for. Names stay under 24 letters, so they fit on one line.
struct WidgetGallery {
    let kind: String
    let name: String
    let about: String
    let url: String

    static let today = WidgetGallery(kind: "MikeToday", name: "Nutrition: Today", about: "See the calories you have eaten today, with protein, carbs and fat", url: "mike://today")
    static let macros = WidgetGallery(kind: "MikeMacros", name: "Nutrition: Macros", about: "Follow your protein, carbs and fat, each next to its goal", url: "mike://macros")
    static let vitamins = WidgetGallery(kind: "MikeVitamins", name: "Nutrition: Vitamins", about: "Check your vitamins, minerals, electrolytes and score for today", url: "mike://micros")
    static let water = WidgetGallery(kind: "MikeWater", name: "Nutrition: Water", about: "Log water with one tap and see how much you have had today", url: "mike://today")
    static let week = WidgetGallery(kind: "MikeWeek", name: "Training: This week", about: "See the days you lifted this week, with volume, sets and records", url: "mike://train?page=stats")
    static let muscles = WidgetGallery(kind: "MikeMuscles", name: "Training: Muscles", about: "See which muscles your workouts trained this week", url: "mike://train?page=muscles")
    static let start = WidgetGallery(kind: "MikeStartWorkout", name: "Training: Start workout", about: "Open the page where you start a workout, or go back to the one in progress", url: "mike://train?page=start")
    static let numbers = WidgetGallery(kind: "MikeTrainingNumbers", name: "Training: Volume", about: "Compare the weight you lifted each day this week, with sets and records", url: "mike://train?page=stats")

    /// The widgets drawn from TodayWidgetSnapshot. Water has its own state and reloads itself.
    static let food = [today, macros, vitamins]
    /// The widgets drawn from TrainingWidgetSnapshot.
    static let training = [week, muscles, start, numbers]
}
