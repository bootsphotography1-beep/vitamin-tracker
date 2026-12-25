/// Every setting worth drawing for the widgets that have one, by kind. The first is the default.
let choices: [String: [(String, Any?)]] = [
    "MikeToday": [("both", TodayWidgetIntent(show: .both)), ("macro", TodayWidgetIntent(show: .macro)), ("micro", TodayWidgetIntent(show: .micro))],
]
