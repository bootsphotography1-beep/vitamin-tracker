import SwiftUI

/// The fullscreen tutorial. Nothing in 3D exists before it opens, and it lets go of all of it when it closes.
@available(iOS 18, *)
public final class LiftTutorial: UIHostingController<LiftPlayer>, UIViewControllerTransitioningDelegate {
  private let onClose: () -> Void

  /// Fails when this package has no model for `lift`.
  public init(lift id: String, body: LiftBody, words: LiftWords, onClose: @escaping () -> Void) throws {
    guard let lift = try LiftLibrary.bundled.lifts().first(where: { $0.id == id }) else { throw LiftError.missing(id) }
    self.onClose = onClose
    let door = Door()
    super.init(rootView: LiftPlayer(lift, body: body, words: words, onClose: { door.close?() }))
    door.close = { [weak self] in self?.dismiss(animated: true) }
    // Over, not instead of: the workout underneath keeps running.
    modalPresentationStyle = .overFullScreen
    modalPresentationCapturesStatusBarAppearance = true
    transitioningDelegate = self
    view.backgroundColor = UIColor(Color.canvas)
  }
  @available(*, unavailable) required dynamic init?(coder: NSCoder) { nil }

  private final class Door { var close: (() -> Void)? }

  public override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isBeingDismissed else { return }
    LiftStageView.dropShared()
    onClose()
  }

  public override func accessibilityPerformEscape() -> Bool {
    dismiss(animated: true)
    return true
  }

  public func animationController(forPresented presented: UIViewController, presenting: UIViewController,
                                  source: UIViewController) -> (any UIViewControllerAnimatedTransitioning)? { Rise(opens: true) }
  public func animationController(forDismissed dismissed: UIViewController) -> (any UIViewControllerAnimatedTransitioning)? {
    Rise(opens: false)
  }
}

/// Rises into place on Mike's S-curve, and goes back the same way. Reduce Motion only fades.
@available(iOS 18, *)
@MainActor
private final class Rise: NSObject, UIViewControllerAnimatedTransitioning {
  private let opens: Bool
  init(opens: Bool) { self.opens = opens }

  func transitionDuration(using context: (any UIViewControllerContextTransitioning)?) -> TimeInterval {
    UIAccessibility.isReduceMotionEnabled ? 0.2 : opens ? 0.4 : 0.32
  }

  func animateTransition(using context: any UIViewControllerContextTransitioning) {
    guard let page = context.view(forKey: opens ? .to : .from) else { return context.completeTransition(false) }
    let away: CGAffineTransform = UIAccessibility.isReduceMotionEnabled ? .identity : .init(translationX: 0, y: 32)
    if opens {
      if let end = context.viewController(forKey: .to).map(context.finalFrame) { page.frame = end }
      context.containerView.addSubview(page)
      page.alpha = 0
      page.transform = away
    }
    let move = UIViewPropertyAnimator(duration: transitionDuration(using: context),
                                      controlPoint1: CGPoint(x: 0.65, y: 0), controlPoint2: CGPoint(x: 0.35, y: 1)) { [opens] in
      page.alpha = opens ? 1 : 0
      page.transform = opens ? .identity : away
    }
    move.addCompletion { [opens] _ in
      if !opens { page.removeFromSuperview() }
      context.completeTransition(!context.transitionWasCancelled)
    }
    move.startAnimation()
  }
}
