#!/bin/zsh
cd $REPO
SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
(cd native && bash scripts/build-web-bundle.sh bundle >/dev/null 2>&1 && npx cap copy ios >/dev/null 2>&1)
xcodebuild -project native/ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'id=D4E41784-F70E-4397-BD33-5C8D33E1A488' -derivedDataPath $SP/dd CODE_SIGNING_ALLOWED=NO build > $SP/build4.log 2>&1
tail -1 $SP/build4.log
xcrun simctl terminate D4E41784-F70E-4397-BD33-5C8D33E1A488 com.bootsphotography.Mike 2>/dev/null
xcrun simctl install D4E41784-F70E-4397-BD33-5C8D33E1A488 $SP/dd/Build/Products/Debug-iphonesimulator/App.app && echo installed
grep -c "second = window.requestAnimationFrame\|data-splash-fade" native/ios/App/App/public/assets/index-*.js | head -2
