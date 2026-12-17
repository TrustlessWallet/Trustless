import ExpoModulesCore
import UIKit

public final class SheetOutlineModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TrustlessSheetOutline")

    View(SheetOutlineView.self) {
      Prop("strokeColor") { (view: SheetOutlineView, color: UIColor) in
        view.stroke.layer.borderColor = color.cgColor
      }
    }
  }
}

private final class SheetOutlineView: ExpoView {
  // Keep the stroke on a plain child so React Native never restyles its layer.
  let stroke = UIView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    stroke.isUserInteractionEnabled = false
    stroke.backgroundColor = .clear
    stroke.frame = bounds
    stroke.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    stroke.layer.borderWidth = 1
    if #available(iOS 26.0, *) {
      stroke.cornerConfiguration = .corners(radius: .containerConcentric())
    }
    addSubview(stroke)
  }
}
