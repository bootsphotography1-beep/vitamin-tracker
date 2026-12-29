/**
 * How to do each exercise, step by step. Exercises without an entry show their catalogue cues.
 *
 * Source: Open Exercises Dataset (https://github.com/laurentwu/open-exercises-dataset) by Laurent Wu,
 * licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changes made: the steps were
 * formatted for display (trimmed, sentence case, one full stop, numbering removed).
 * scripts/i18n/extract.mjs reads the steps from here.
 */
export const EXERCISE_STEPS: Record<string, { steps: string[] }> = {
  "leg-press": {
    steps: [
      "Sit against the backrest and place both feet near the middle of the footplate, about shoulder-width apart.",
      "Press the sled slightly upward to release the safety catches while keeping your knees softly unlocked.",
      "Bend your hips and knees to lower the sled, stopping before your pelvis rolls off the pad.",
      "Press through both feet to straighten your legs, then engage the catches before stepping off."
    ],
  },
  "goblet-squat": {
    steps: [
      "Stand with feet slightly wider than shoulder width and toes angled gently outward.",
      "Hold one dumbbell vertically against your chest by cupping its upper end with both palms.",
      "Brace your abdomen and bend your hips and knees, lowering between your feet as far as you can keep your heels grounded.",
      "Drive through your whole feet to stand tall, keeping your chest upright."
    ],
  },
  "barbell-back-squat": {
    steps: [
      "Set a barbell securely across your upper traps, step back with feet shoulder-width apart, and turn your toes slightly out.",
      "Take a deep breath into your belly, brace your core tightly, and keep your chest tall.",
      "Bend your hips and knees together and descend as far as you can with your feet planted and your trunk steady.",
      "Drive evenly through your midfoot and heels to stand tall with the bar balanced over your center of foot."
    ],
  },
  "barbell-front-squat": {
    steps: [
      "Rack a barbell across your front shoulders with a clean or cross-arm grip, step back with feet shoulder-width apart, and lift your elbows high.",
      "Brace your core tightly and keep your chest proud.",
      "Bend your knees and hips to descend as far as you can while keeping your elbows lifted and your feet flat.",
      "Drive evenly through your midfoot and heels to stand tall while keeping your elbows elevated."
    ],
  },
  "hack-squat": {
    steps: [
      "Set your back against the hack squat pad, position your shoulders beneath the supports and plant both feet on the platform.",
      "Brace your trunk and straighten your legs enough to release the safety handles.",
      "Bend your hips and knees until you reach a depth you can control with your heels and back supported.",
      "Drive evenly through your full feet to extend your legs and press the sled back up to the starting position."
    ],
  },
  "smith-machine-squat": {
    steps: [
      "Set the bar across your upper back, take an even grip and stand with feet shoulder-width apart slightly ahead of the rails.",
      "Release the hooks, brace your trunk and bend your hips and knees together.",
      "Descend as far as you can keep your feet flat and your pelvis steady.",
      "Drive evenly through your midfoot and heels to extend your legs smoothly back to standing."
    ],
  },
  "kettlebell-front-squat": {
    steps: [
      "Clean two kettlebells into the front rack position with your wrists straight, elbows tucked tight in front of your ribs, and feet shoulder-width apart.",
      "Brace your core, keep your chest upright, and sit down between your hips by bending your hips and knees together.",
      "Descend only as far as you can keep your heels down, the bells steady and your back braced.",
      "Drive forcefully through your midfoot and heels to stand straight back up to the starting position."
    ],
  },
  "bodyweight-squat": {
    steps: [
      "Stand tall with your feet shoulder-width apart, toes turned slightly out, and arms ready in front for balance.",
      "Brace your core and keep your chest lifted.",
      "Bend your hips and knees together and sit between your feet as far as you can keep your heels down and torso steady.",
      "Drive evenly through your midfoot and heels to extend your hips and knees back to standing."
    ],
  },
  "dumbbell-rdl": {
    steps: [
      "Stand tall with feet hip-width apart, knees slightly bent, holding dumbbells in front of your thighs.",
      "Brace your core, set your shoulders back, and push your hips straight backward with a flat spine.",
      "Guide the dumbbells close to your legs until your hamstrings feel taut and you can still keep your back neutral.",
      "Drive your hips forward and squeeze your glutes to stand tall again."
    ],
  },
  "barbell-rdl": {
    steps: [
      "Stand tall with feet hip-width apart, holding a barbell overhand against your thighs with a slight bend in your knees.",
      "Brace your trunk and draw the bar gently against your thighs with straight arms.",
      "Push your hips straight back as you slide the bar down close to your legs until you feel a firm hamstring stretch.",
      "Drive your hips powerfully forward and squeeze your glutes to stand tall again."
    ],
  },
  "barbell-deadlift": {
    steps: [
      "Stand with feet hip-width apart and the barbell over your midfoot, then hinge and bend your knees to grip outside your shins.",
      "Pull your chest slightly up, engage your lats to take slack out of the bar, and brace your core tightly.",
      "Push the floor away smoothly through your feet, extending your hips and knees together until you stand tall.",
      "Hinge back at your hips first, then bend your knees once the bar clears them to return it gently to the floor."
    ],
  },
  "sumo-deadlift": {
    steps: [
      "Stand with a wide stance over a barbell, turn your toes outward roughly 45 degrees, and grip the bar straight down inside your knees.",
      "Pull your chest upright, engage your lats to remove slack, and drive your knees outward over your toes.",
      "Push the floor apart smoothly through both feet to extend your hips and knees until standing tall.",
      "Hinge back at your hips and bend your knees to lower the bar smoothly back to the floor."
    ],
  },
  "trap-bar-deadlift": {
    steps: [
      "Stand in the center of the trap bar with feet hip-width apart.",
      "Bend your hips and knees to grasp the middle of each handle with your arms straight.",
      "Set your lats down, lift your chest slightly, and brace your core tightly to take slack out of the handles.",
      "Drive forcefully through your midfoot and heels to extend your hips and knees together until you stand tall with shoulders aligned over your hips.",
      "Hinge back at your hips and bend your knees smoothly to lower the trap bar back to the floor under control."
    ],
  },
  "good-morning": {
    steps: [
      "Rest a barbell securely across your upper back, stand with feet shoulder-width apart, and unlock your knees slightly.",
      "Brace your abdomen and secure the bar against your upper back with an even grip.",
      "Hinge smoothly back at your hips to incline your torso forward until you feel a clear hamstring stretch.",
      "Drive your hips powerfully forward and squeeze your glutes to return upright."
    ],
  },
  "kettlebell-swing": {
    steps: [
      "Stand just behind the bell with your feet outside hip width and hinge at the hips to grasp the handle with both hands.",
      "Hike the kettlebell firmly back between your upper thighs while packing your lats down.",
      "Snap your hips powerfully forward and squeeze your glutes and abs to project the kettlebell forward up to roughly chest height with straight arms.",
      "Let the bell fall and hinge as it reaches your thighs.",
      "To finish, guide the bell forward onto the floor after the backswing."
    ],
  },
  "single-leg-dumbbell-rdl": {
    steps: [
      "Stand tall holding a dumbbell in one hand or both hands in front of your thighs, shifting your weight onto one slightly bent standing leg.",
      "Hinge forward at the hips while extending your free leg straight behind you, lowering the weight close to your standing shin.",
      "Stop when your torso is nearly parallel to the floor or you feel a firm stretch in your standing hamstring with a flat back.",
      "Drive your hips forward and squeeze your glute to return upright, and switch legs after completing one side."
    ],
  },
  "bulgarian-split-squat": {
    steps: [
      "Hold the dumbbells at your sides and rest the top of your rear foot on the bench behind you.",
      "Brace your core and lower your hips by bending your front knee until your front thigh approaches parallel.",
      "Push through your front foot to straighten that leg and rise.",
      "Complete the working leg, then switch sides and repeat."
    ],
  },
  "walking-lunge": {
    steps: [
      "Stand tall holding a dumbbell in each hand at your sides with your shoulders back and core braced.",
      "Step forward and bend both knees, bringing your rear knee toward the floor with the front foot flat.",
      "Push through your front foot to stand up and smoothly step your rear foot forward into the next lunge.",
      "Continue alternating legs with each step while maintaining an upright torso and steady rhythm."
    ],
  },
  "reverse-lunge": {
    steps: [
      "Stand tall with feet hip-width apart holding a dumbbell at each side.",
      "Step one foot straight back, landing lightly on the ball of that foot.",
      "Bend both knees to lower your hips until your rear knee approaches the floor.",
      "Drive through your front foot to stand tall again and alternate the stepping leg."
    ],
  },
  "split-squat": {
    steps: [
      "Stand in a split stance with your rear heel lifted and a dumbbell in each hand.",
      "Keep your torso upright, brace your core, and bend both knees to lower your back knee straight down toward the floor.",
      "Descend until your front thigh is roughly parallel to the floor and your back knee hovers just above the ground.",
      "Press through your front foot to rise, then switch legs."
    ],
  },
  "step-up": {
    steps: [
      "Stand facing a sturdy box holding a dumbbell in each hand at your sides with your chest tall.",
      "Place your entire working foot firmly on top of the box.",
      "Drive through the heel and midfoot of your elevated leg to lift your body straight up until that hip and knee are fully extended.",
      "Lower your trailing foot slowly back to the floor under control, and switch legs after completing one side."
    ],
  },
  "lateral-lunge": {
    steps: [
      "Stand tall with feet together and hold a dumbbell at each side.",
      "Step wide to one side with toes pointing mostly forward.",
      "Sit your hips back over the stepping foot, bending that knee while keeping the trailing leg straight.",
      "Drive off the bent leg to return to standing and alternate sides."
    ],
  },
  "machine-chest-press": {
    steps: [
      "Adjust the seat until the handles are level with the middle of your chest, then sit with your feet flat.",
      "Set your upper back against the pad and grip the handles with straight wrists and elbows slightly below shoulder height.",
      "Press the handles forward smoothly until your arms are extended without locking your elbows hard.",
      "Bring the handles slowly back toward your chest until you feel a comfortable stretch across your pecs."
    ],
  },
  "barbell-bench-press": {
    steps: [
      "Lie on the bench with your feet planted and take a full overhand grip just outside shoulder width.",
      "Set your shoulder blades against the bench, brace your trunk and unrack the bar over your shoulders.",
      "Lower the bar smoothly to your mid-to-lower chest with your elbows angled roughly 45 degrees from your torso.",
      "Drive the bar up and slightly back over your shoulders until your arms extend fully."
    ],
  },
  "incline-barbell-bench-press": {
    steps: [
      "Set the bench to a moderate incline, lie back with feet planted and grip the bar just outside shoulder width.",
      "Set your shoulder blades against the pad, brace your trunk and bring the bar over your shoulders.",
      "Lower the bar smoothly to your upper chest while keeping your wrists stacked over your elbows.",
      "Press the bar straight back up over your shoulders until your arms extend fully."
    ],
  },
  "dumbbell-bench-press": {
    steps: [
      "Sit on a flat bench with dumbbells on your thighs, then lie back and plant your feet flat.",
      "Set your shoulder blades back and hold both dumbbells above your shoulders with palms facing forward.",
      "Bend your elbows at a slight angle from your ribs to lower the dumbbells beside your chest.",
      "Press both dumbbells smoothly back above your shoulders until your arms straighten."
    ],
  },
  "incline-dumbbell-press": {
    steps: [
      "Set an adjustable bench to a moderate incline, lie back, and plant both feet flat on the floor.",
      "Hold a dumbbell beside each side of your upper chest with palms forward and forearms vertical.",
      "Press both dumbbells upward until your arms straighten above your shoulders.",
      "Lower the dumbbells slowly under control back to the sides of your upper chest."
    ],
  },
  "smith-machine-incline-press": {
    steps: [
      "Incline the bench and position it so the bar tracks over your upper chest.",
      "Lie back with feet planted and grasp the bar just outside shoulder width.",
      "Set your shoulder blades against the pad before releasing the hooks.",
      "Lower the bar smoothly down toward your upper chest while keeping your elbows angled roughly 45 degrees from your torso.",
      "Press the bar straight back up along the rails to full arm extension."
    ],
  },
  "push-up": {
    steps: [
      "Start on the floor in a high plank with your hands slightly wider than shoulder-width, fingers spread, and body aligned straight from head to heels.",
      "Brace your abs and squeeze your glutes tightly to keep your torso rigid.",
      "Bend your elbows at roughly a 45-degree angle from your ribs to lower your chest smoothly until it hovers just above the floor.",
      "Press firmly through your palms to extend your elbows back to the starting plank position."
    ],
  },
  "parallel-bar-dip": {
    steps: [
      "Grip the parallel bars and press up to support yourself with arms straight and shoulders set down.",
      "Lean your torso forward slightly and bend your knees behind you to align your chest over the bars.",
      "Bend your elbows to lower your chest between the bars until you feel a comfortable chest stretch.",
      "Press firmly through the bars to straighten your arms while maintaining your slight forward lean."
    ],
  },
  "close-grip-bench-press": {
    steps: [
      "Lie on the bench with both feet planted and grasp the bar at about shoulder width.",
      "Set your shoulder blades against the bench, brace your trunk and unrack the bar over your shoulders.",
      "Lower the bar slowly to your lower chest while keeping your elbows tucked close to your ribs.",
      "Press the bar straight back up until your elbows are fully extended."
    ],
  },
  "seated-dumbbell-shoulder-press": {
    steps: [
      "Sit tall on a bench with feet planted flat and your core braced.",
      "Hold a dumbbell beside each shoulder with palms facing forward and forearms vertical.",
      "Press both dumbbells overhead until your arms extend without clanking them together.",
      "Lower both dumbbells slowly under control back to shoulder level."
    ],
  },
  "barbell-overhead-press": {
    steps: [
      "Stand with feet shoulder-width apart, rest a barbell across your front shoulders, and grip it just outside shoulder width with vertical forearms.",
      "Squeeze your glutes, brace your abs tightly, and tuck your chin slightly back to clear the bar path.",
      "Press the bar straight overhead until your elbows lock out and the bar balances directly over your midfoot.",
      "Lower the bar smoothly down in front of your face back to your front shoulders."
    ],
  },
  "machine-shoulder-press": {
    steps: [
      "Set the seat so the handles are near shoulder height and sit with both feet planted.",
      "Rest your back against the pad and grasp the handles with your wrists stacked over your elbows.",
      "Press the handles smoothly overhead until your arms are extended without forcefully locking your elbows.",
      "Lower the handles slowly back down to shoulder level without letting the weight stack touch down."
    ],
  },
  "arnold-press": {
    steps: [
      "Sit upright on a bench with feet flat and hold a dumbbell in front of each shoulder, palms facing you.",
      "Brace your core with elbows tucked in front of your ribs and wrists neutral.",
      "Rotate your palms forward and open your elbows as you press both dumbbells smoothly overhead.",
      "Lower the dumbbells under control, rotating your palms back toward your face at shoulder level."
    ],
  },
  "landmine-press": {
    steps: [
      "Face a bar secured at its far end and hold the free end at one shoulder.",
      "Brace your trunk and drive the bar up and forward with that arm.",
      "Return the end of the bar to your shoulder.",
      "Switch sides after finishing this side."
    ],
  },
  "kettlebell-overhead-press": {
    steps: [
      "Stand tall with your feet shoulder-width apart and hold one kettlebell in the front rack position with your forearm vertical and wrist straight.",
      "Squeeze your glutes, brace your abs, and make a firm fist with your free hand out to the side to build full-body tension.",
      "Press the bell overhead until your elbow straightens and your wrist is stacked above your shoulder.",
      "Lower the bell smoothly back into the front rack position, and switch arms after completing one side."
    ],
  },
  "seated-cable-row": {
    steps: [
      "Sit upright at a low cable row station with knees slightly bent and feet braced on the footplates.",
      "Reach forward to grip the handle with both hands, keeping your spine tall and shoulders set.",
      "Pull the handle toward your lower ribs by driving your elbows straight back beside your torso.",
      "Squeeze your shoulder blades together briefly, then extend your arms forward under control."
    ],
  },
  "barbell-bent-over-row": {
    steps: [
      "Stand with feet hip-width apart, grasp a barbell just outside shoulder width with an overhand grip, and hinge forward at the hips with soft knees.",
      "Brace your core with a flat spine so the bar hangs straight down beneath your shoulders.",
      "Drive your elbows smoothly behind you to pull the bar toward your lower ribs while squeezing your shoulder blades together.",
      "Lower the bar slowly back to full arm extension without changing your torso angle."
    ],
  },
  "chest-supported-dumbbell-row": {
    steps: [
      "Set an adjustable bench to a moderate incline and lie face down with your feet planted firmly.",
      "Hold a dumbbell in each hand with palms facing each other and arms hanging beneath your shoulders.",
      "Drive your elbows back toward your hips until the dumbbells reach the sides of your ribs.",
      "Squeeze your shoulder blades briefly, then lower the dumbbells fully under control."
    ],
  },
  "chest-supported-machine-row": {
    steps: [
      "Sit in a seated row machine with your chest braced squarely against the pad, feet flat on the footrests or floor, and hands gripping the handles.",
      "Start with your arms extended straight in front of you and your shoulders relaxed forward into a mild stretch.",
      "Drive your elbows back to pull the handles toward your torso while squeezing your shoulder blades firmly together.",
      "Control the handles slowly back to full arm extension before starting the next repetition."
    ],
  },
  "one-arm-dumbbell-row": {
    steps: [
      "Take a staggered stance, hinge at your hips and brace a forearm on your front thigh.",
      "Hold the dumbbell in your opposite hand and let that arm hang beneath your shoulder, palm inward.",
      "Pull the dumbbell back toward your hip by driving your elbow close to your ribs and squeezing your lat and upper back.",
      "Lower the dumbbell smoothly to full arm extension, and switch sides after completing one arm."
    ],
  },
  "t-bar-row": {
    steps: [
      "Lie chest-down on a T-bar row machine with your feet planted firmly on the footplates and grasp either the wide or neutral handles firmly.",
      "Lift the lever off its rest so your arms hang straight down with a slight stretch across your upper back.",
      "Pull the handles smoothly up toward your chest by driving your elbows back and squeezing your shoulder blades tightly together.",
      "Straighten your arms under control and return the lever to its rest when you finish."
    ],
  },
  "inverted-row": {
    steps: [
      "Lie beneath a waist-high bar and grasp it overhand just outside shoulder width.",
      "Extend your legs, plant your heels and lift your hips until your body forms a straight line.",
      "Draw your elbows behind your ribs until your chest approaches the underside of the bar.",
      "Pause briefly at the top, then lower your body slowly back to full arm extension."
    ],
  },
  "face-pull": {
    steps: [
      "Attach a rope to a cable set near eye level and grip one end in each hand with thumbs pointing back.",
      "Step back into a staggered or athletic stance until the cable is taut with your arms extended forward.",
      "Pull the rope toward your face while driving your elbows wide and rotating your hands beside your ears.",
      "Pause briefly with your shoulder blades squeezed, then extend your arms forward under control."
    ],
  },
  "lat-pulldown": {
    steps: [
      "Adjust the thigh pad, grasp the bar overhand just outside shoulder width and sit with your thighs secured beneath the pad.",
      "Sit tall with a slight natural lean back and start with your arms fully extended overhead.",
      "Pull the bar smoothly down toward your upper chest by driving your elbows downward and squeezing your lats and shoulder blades together.",
      "Control the bar slowly back overhead until your arms are fully extended and your lats feel stretched."
    ],
  },
  "neutral-grip-lat-pulldown": {
    steps: [
      "Fit parallel handles to the high pulley and adjust the thigh pads to hold your legs in place.",
      "Grip the handles with palms facing each other and sit tall with your arms overhead and a slight backward lean.",
      "Pull the handles smoothly down toward your upper chest by driving your elbows straight downward beside your ribs.",
      "Control the handles slowly back overhead to full arm extension without letting the stack slam."
    ],
  },
  "pull-up": {
    steps: [
      "Grip a pull-up bar slightly wider than shoulder-width with your palms facing away from you and hang with straight arms.",
      "Engage your lats by drawing your shoulder blades slightly down and brace your core with your legs steady beneath you.",
      "Pull your chest smoothly upward toward the bar by driving your elbows down and back until your chin clears the bar.",
      "Lower yourself slowly back down to a full straight-arm hang."
    ],
  },
  "chin-up": {
    steps: [
      "Grip a pull-up bar with palms facing you about shoulder-width apart and hang with arms straight.",
      "Engage your shoulder blades downward and brace your core with legs straight or ankles crossed.",
      "Pull your elbows down toward your ribs until your chin clears the top of the bar.",
      "Lower yourself under control until your arms straighten back into a full hang."
    ],
  },
  "assisted-pull-up": {
    steps: [
      "Select the counterweight on an assisted pull-up machine, take a wider-than-shoulder overhand grip, and kneel smoothly on the assistance pad.",
      "Begin from straight arms with your shoulder blades drawn slightly down and your abs braced.",
      "Pull your elbows down and back toward your sides until your chin clears handle height.",
      "Lower yourself with control until your arms return to full extension without bouncing the pad."
    ],
  },
  "straight-arm-pulldown": {
    steps: [
      "Stand facing a high pulley with feet hip-width apart and grip the bar overhand above shoulder height.",
      "Step back slightly and hinge mildly at your hips until the cable is taut and your torso is braced.",
      "Sweep the bar down in a wide arc toward your thighs while holding a slight bend in your elbows.",
      "Squeeze your lats briefly at the bottom, then raise the bar back overhead under control."
    ],
  },
  "dumbbell-bicep-curl": {
    steps: [
      "Stand with your feet hip-width apart and hold a dumbbell at each side with your palms forward.",
      "Bend both elbows to lift the dumbbells toward the fronts of your shoulders.",
      "Extend your elbows slowly until your hands return to your thighs."
    ],
  },
  "hammer-curl": {
    steps: [
      "Stand holding dumbbells alongside your thighs with your thumbs pointing forward.",
      "Curl both dumbbells toward your shoulders while keeping your palms facing each other.",
      "Lower the dumbbells until your elbows straighten."
    ],
  },
  "incline-dumbbell-curl": {
    steps: [
      "Set an adjustable bench to a moderate incline, sit back, and plant both feet flat.",
      "Hold a dumbbell in each hand palms forward, letting your arms hang vertically behind your torso.",
      "Bend your elbows to curl both dumbbells toward your shoulders without swinging your upper arms forward.",
      "Lower the dumbbells slowly until your arms hang straight at your sides again."
    ],
  },
  "ez-bar-curl": {
    steps: [
      "Stand with your feet shoulder-width apart and hold the EZ bar in front of your thighs with a comfortable underhand grip.",
      "Pin your elbows to your sides, brace your core, and keep your chest upright.",
      "Curl the bar smoothly up toward your shoulders by flexing at the elbows without shifting your upper arms forward.",
      "Pause briefly to contract your biceps at the top, then lower the bar with control back to the start."
    ],
  },
  "preacher-curl": {
    steps: [
      "Sit at the preacher bench with your upper arms supported on the pad and hold the EZ bar with an underhand grip.",
      "Begin with your arms extended down the pad with a slight unlock at the elbows.",
      "Curl the EZ bar smoothly upward toward your shoulders while keeping your upper arms pressed into the pad.",
      "Lower the bar slowly back down to the bottom stretch under full control."
    ],
  },
  "cable-bicep-curl": {
    steps: [
      "Stand facing a low pulley and hold its bar palms up in front of your thighs.",
      "Bend your elbows to draw the bar toward your shoulders.",
      "Unbend your elbows slowly to return the bar to thigh level."
    ],
  },
  "reverse-ez-bar-curl": {
    steps: [
      "Stand tall with your feet shoulder-width apart and hold an EZ bar in front of your thighs with an overhand palms-down grip on the outer angles.",
      "Tuck your elbows close to your sides and brace your core.",
      "Curl the bar upward toward your shoulders while keeping your palms facing down and wrists neutral.",
      "Lower the bar slowly back to arm's length with full control."
    ],
  },
  "cable-triceps-pushdown": {
    steps: [
      "Face a high cable bar and grasp it overhand with your elbows bent beside your ribs.",
      "Straighten both elbows to bring the bar down in front of your thighs.",
      "Let the bar rise until your forearms return near horizontal."
    ],
  },
  "rope-triceps-pushdown": {
    steps: [
      "Face a high cable rope and grasp an end in each hand with your elbows bent beside your ribs.",
      "Extend both elbows and let the ends separate beside your thighs.",
      "Bring your hands back up with control."
    ],
  },
  "overhead-cable-triceps-extension": {
    steps: [
      "Attach a rope to a high pulley and stand facing away from the machine in a staggered stance.",
      "Hold one rope end in each hand behind your head with your torso leaned slightly forward and elbows pointing up.",
      "Straighten both elbows to press the rope forward and overhead until your arms extend.",
      "Bend your elbows under control to return your hands behind your head."
    ],
  },
  "ez-bar-skullcrusher": {
    steps: [
      "Lie on a flat bench, plant your feet and hold the EZ bar above your chest with a close overhand grip.",
      "Angle your upper arms slightly back behind vertical so tension stays on your triceps at the top.",
      "Bend your elbows to guide the bar just behind the crown of your head.",
      "Extend your elbows to press the bar back up to the starting position while keeping your upper arms fixed."
    ],
  },
  "dumbbell-overhead-triceps-extension": {
    steps: [
      "Sit upright on a bench with feet planted flat and cup one end of a dumbbell with both palms.",
      "Press the dumbbell straight overhead with your core braced and elbows pointing forward.",
      "Bend both elbows under control to lower the dumbbell behind your head.",
      "Extend your elbows smoothly to lift the dumbbell back overhead."
    ],
  },
  "machine-triceps-dip": {
    steps: [
      "Sit upright against the backrest with your feet planted and grip the handles beside your torso.",
      "Brace your core and keep your elbows tucked close to your sides with your shoulders pressed down.",
      "Press both handles straight downward until your arms are extended and your triceps are firmly contracted.",
      "Allow the handles to rise slowly back to the starting position without letting your shoulders shrug upward."
    ],
  },
  "seated-leg-curl": {
    steps: [
      "Adjust the leg curl seat so your knees align with the machine pivots and your back rests against the pad.",
      "Position the roller just above your heels, secure the thigh pad and hold the side handles.",
      "Flex your knees smoothly to pull the roller down and back underneath the seat as far as comfortable, squeezing your hamstrings strongly.",
      "Control the lever slowly back to near full leg extension without letting the weight stack bang."
    ],
  },
  "lying-leg-curl": {
    steps: [
      "Lie face down with your knees aligned with the machine pivot and the roller against your lower calves, just above your heels.",
      "Take the handles and keep your hips against the pad.",
      "Flex your knees smoothly to curl the roller up toward your glutes, squeezing your hamstrings firmly at the top.",
      "Lower the pad slowly back toward full leg extension without letting the weight stack drop abruptly."
    ],
  },
  "nordic-hamstring-curl": {
    steps: [
      "Kneel on the floor with your knees hip-width apart and have a partner hold your ankles firmly down.",
      "Brace your abs and squeeze your glutes tightly so your torso and thighs form a single straight line from knees to head.",
      "Lower your body forward toward the floor as slowly as possible by resisting gravity with your hamstrings while keeping your hips straight.",
      "Reach your hands toward the floor and bend your elbows to cushion the landing.",
      "Push gently with your hands and draw yourself upright with your hamstrings."
    ],
  },
  "banded-leg-curl": {
    steps: [
      "Stand behind a chair or face a wall, touch it lightly for balance and shift onto one leg.",
      "Keep your thighs aligned side by side and lift your working foot slightly off the floor.",
      "Contract your hamstring smoothly to curl your working heel straight up toward your glute while keeping your working knee pointing straight down.",
      "Lower your foot slowly back down just short of the floor, and switch legs after completing one side."
    ],
  },
  "leg-extension": {
    steps: [
      "Sit against the back pad with your knees level with the machine pivot and the roller just above your ankles.",
      "Grip the side handles firmly to keep your hips planted down in the seat.",
      "Extend both knees smoothly until your legs are nearly straight, squeezing your quadriceps firmly at the top.",
      "Lower the roller slowly back to the starting bend without letting the weight stack bang down."
    ],
  },
  "single-leg-extension": {
    steps: [
      "Sit firmly against the backrest with your knees aligned to the machine pivot, grip the side handles, and hook one ankle behind the shin pad.",
      "Brace your hips into the seat and extend your working knee smoothly until your leg is fully straight.",
      "Pause briefly at the top to contract your quadriceps hard while keeping the opposite leg relaxed.",
      "Lower the pad slowly back to the start without letting the stack slam, then switch legs after completing one side."
    ],
  },
  "reverse-nordic": {
    steps: [
      "Kneel upright on a padded surface with your knees hip-width apart, tops of your feet flat behind you, and arms crossed over your chest.",
      "Squeeze your glutes and brace your abs tightly so your torso and thighs stay aligned in one straight line.",
      "Lean smoothly backward from your knees under strict control as far as your quadriceps and knees allow without pain.",
      "Contract your quadriceps powerfully to pull your straight body cleanly back to the tall kneeling start."
    ],
  },
  "hip-thrust": {
    steps: [
      "Sit on the floor with your upper back against a sturdy bench and knees bent, feet planted flat.",
      "Place a dumbbell across your hip crease and hold both ends securely with your hands.",
      "Drive through your heels to lift your hips until your torso and thighs form a straight line.",
      "Squeeze your glutes briefly at the top, then lower your hips back down under control."
    ],
  },
  "barbell-hip-thrust": {
    steps: [
      "Sit on the floor with your upper back braced across a flat bench, feet planted hip-width apart, and a barbell centered over your hip creases.",
      "Hold the bar steady with both hands, tuck your chin slightly, and brace your core tightly.",
      "Drive through your heels to raise your hips until your torso and thighs form a horizontal line with shins vertical.",
      "Squeeze your glutes firmly at the top, then hinge at your hips to lower your pelvis smoothly back down."
    ],
  },
  "machine-hip-thrust": {
    steps: [
      "Settle your upper back against the support, plant both feet on the platform and secure the pad across your hip creases.",
      "Brace your abdomen and press through your feet to drive your hips upward against the pad.",
      "Stop when your hips are extended and your torso lines up with your thighs.",
      "Lower your hips smoothly and settle the machine into its resting position before releasing the pad."
    ],
  },
  "back-extension": {
    steps: [
      "Anchor your ankles securely in a hyperextension bench with the top edge of the pad resting just below your hip creases.",
      "Cross your arms over your chest or rest your fingertips behind your ears with your spine neutral.",
      "Hinge smoothly forward at your hips to lower your torso down toward the floor while keeping your back flat.",
      "Squeeze your glutes and lower back to raise your torso back until it forms a straight line with your legs."
    ],
  },
  "cable-pull-through": {
    steps: [
      "Attach a rope to a low pulley, straddle the cable facing away, and hold an end in each hand.",
      "Walk forward a couple of steps into a shoulder-width stance so the cable pulls taut between your legs.",
      "Push your hips straight back with soft knees and a flat back as your hands travel between your thighs.",
      "Drive your hips forward and squeeze your glutes to stand tall while keeping your arms straight."
    ],
  },
  "standing-calf-raise": {
    steps: [
      "Set your shoulders under the pads and place the balls of your feet on the footplate with your heels free.",
      "Stand straight up with your knees softly unlocked, core braced, and hands resting lightly on the shoulder pad handles.",
      "Lower your heels until you feel comfortable tension through both calves.",
      "Push through the balls of both feet to lift your heels, then lower them under control."
    ],
  },
  "seated-calf-raise": {
    steps: [
      "Sit with the balls of your feet on the footplate and your heels free, then secure the pads just above your knees.",
      "Raise your heels enough to take pressure off the catch, then release the safety lever.",
      "Lower your heels until you feel a comfortable stretch through your calves.",
      "Raise your heels smoothly and reengage the catch before removing your legs when finished."
    ],
  },
  "leg-press-calf-raise": {
    steps: [
      "Set the safety stops and sit with your hips supported and the balls of your feet secure on the footplate, heels clear.",
      "Support the sled with your legs nearly straight and keep your knees slightly bent.",
      "Lower your heels gradually until you feel a comfortable calf stretch without losing contact through your forefeet.",
      "Press through the balls of your feet to raise your heels, then lower them under control and secure the sled to finish."
    ],
  },
  "single-leg-dumbbell-calf-raise": {
    steps: [
      "Stand with a dumbbell beside one thigh and steady yourself against a wall with your free hand if needed.",
      "Lift the foot on your unloaded side slightly off the floor so all your weight rests on the working leg.",
      "Press through the ball of your standing foot to raise your heel as high as possible, squeezing your calf at the top.",
      "Lower your heel slowly back to the floor, and switch legs and hands after finishing one side."
    ],
  },
  "farmers-walk": {
    steps: [
      "Stand between two dumbbells, hinge your hips and bend your knees with a flat back to grip them.",
      "Drive through your feet to stand tall, setting your shoulders down and bracing your core.",
      "Walk forward with crisp, steady steps while holding the dumbbells calmly beside your thighs.",
      "Come to a controlled stop and hinge with bent knees to set both dumbbells down safely."
    ],
  },
  "suitcase-carry": {
    steps: [
      "Stand beside a heavy kettlebell, hinge down with a flat back, and lift it to standing in one hand at your side.",
      "Brace your core, level your shoulders, and pack your loaded shoulder blade back and down.",
      "Walk forward with steady, controlled steps while resisting any side lean toward or away from the kettlebell.",
      "Set the bell down safely with a hip hinge after covering the target distance, then switch hands."
    ],
  },
  "trap-bar-carry": {
    steps: [
      "Step inside a loaded trap bar, hinge with a flat back, and grip the center of both side handles firmly.",
      "Brace your core, drive through your feet to stand tall, and pack your shoulders back and down.",
      "Walk forward with quick, controlled steps while keeping your torso upright and preventing the bar from swaying.",
      "Come to a controlled stop and hinge down with a flat spine to set the bar back on the floor."
    ],
  },
  "plank": {
    steps: [
      "Lie face down on the floor, place your forearms flat on the ground with your elbows directly under your shoulders, and tuck your toes under.",
      "Lift your body off the floor so you balance on your forearms and toes in a straight line from head to heels.",
      "Brace your abs firmly, squeeze your glutes, and gently pull your elbows toward your toes without moving them to create full-body tension.",
      "Hold the position steadily while breathing evenly for the target duration, then lower your knees gently to finish."
    ],
  },
  "cable-crunch": {
    steps: [
      "Attach a rope to a high pulley and kneel facing the machine a short distance back.",
      "Hold the rope ends beside your temples and hinge slightly at the hips to create tension.",
      "Exhale and curl your ribs down toward your pelvis, rounding your upper and middle back.",
      "Pause briefly at peak contraction, then uncurl slowly back to the starting position."
    ],
  },
  "hanging-leg-raise": {
    steps: [
      "Hang from a pull-up bar with a shoulder-width overhand grip, straight arms, and your legs extended straight down together.",
      "Engage your lats slightly to stabilize your torso and brace your core.",
      "Raise both legs together toward horizontal, curling your pelvis upward only as far as you can control without swinging.",
      "Lower your legs slowly back to the starting hang with full control."
    ],
  },
  "ab-wheel-rollout": {
    steps: [
      "Kneel on the floor holding the ab wheel handles directly beneath your shoulders with straight arms.",
      "Tuck your pelvis slightly, brace your abs tightly, and squeeze your glutes to lock your spine neutral.",
      "Roll the wheel slowly forward while letting your hips and shoulders move together as far as you can hold a flat lower back.",
      "Press downward through the handles and contract your abs and lats to pull the wheel smoothly back beneath your shoulders."
    ],
  },
  "dead-bug": {
    steps: [
      "Lie on your back with arms extended toward the ceiling and hips and knees bent at right angles.",
      "Exhale gently and press your lower back firmly against the floor to brace your core.",
      "Slowly reach one arm behind you while extending the opposite leg toward the floor.",
      "Draw both limbs back to center with control and alternate sides."
    ],
  },
  "copenhagen-plank": {
    steps: [
      "Lie on your side perpendicular to a sturdy bench with your bottom forearm beneath your shoulder and your top inner ankle or knee resting on the bench.",
      "Brace your core, press your top leg firmly into the bench, and lift your hips until your body forms a straight line.",
      "Raise your lower leg slightly off the floor to hover beneath the bench while keeping your pelvis stacked.",
      "Hold steadily for the target duration, lower your hips gently, and switch sides."
    ],
  },
  "cable-woodchop": {
    steps: [
      "Stand sideways to a high pulley with both hands on its handle near the shoulder closest to the machine.",
      "Turn your chest and hips away from the pulley and draw the handle diagonally toward the opposite hip.",
      "Reverse the turn to guide your hands back up.",
      "Switch sides and repeat the movement."
    ],
  },
  "pallof-press": {
    steps: [
      "Stand side-on to a chest-height pulley and hold its handle against your sternum with both hands.",
      "Extend your arms straight ahead while keeping your chest facing forward.",
      "Draw your hands back to your sternum.",
      "Switch sides and repeat the movement."
    ],
  },
  "banded-pallof-press": {
    steps: [
      "Stand sideways to a chest-height band anchor with your feet shoulder-width apart, clasping the band against your sternum until it holds firm tension.",
      "Brace your abs and glutes tightly with your knees slightly soft.",
      "Press your hands straight out in front of your chest until your arms extend fully while resisting the sideways pull.",
      "Draw your hands slowly back to your chest, then turn around and switch sides after completing one side."
    ],
  },
  "dumbbell-lateral-raise": {
    steps: [
      "Stand with a dumbbell beside each thigh and your elbows slightly bent.",
      "Raise the dumbbells out to the sides and slightly forward until your upper arms approach horizontal.",
      "Lower them along the same path."
    ],
  },
  "cable-lateral-raise": {
    steps: [
      "Stand between two low pulleys and take the opposite handle in each hand so the cables cross in front of you.",
      "Let your hands rest near the opposite thighs with your elbows softly bent.",
      "Sweep your arms out and slightly forward until they reach shoulder height.",
      "Guide your hands down along the same arcs."
    ],
  },
  "machine-lateral-raise": {
    steps: [
      "Adjust the seat so your shoulders align with the pivots, then rest your outer upper arms against the pads.",
      "Grip the handles lightly and sit tall against the backrest.",
      "Raise both arms smoothly out to the sides until your elbows reach roughly shoulder height.",
      "Lower the pads slowly back to your sides under control without letting the weight stack bang."
    ],
  },
  "cable-chest-fly": {
    steps: [
      "Stand centered ahead of two chest-height pulleys in a staggered stance with one handle in each hand.",
      "Brace your core with a slight forward lean and open your arms wide with softly bent elbows.",
      "Sweep both handles forward in wide arcs until your hands meet in front of your chest.",
      "Squeeze your chest briefly, then open your arms back under control until your elbows align with your torso."
    ],
  },
  "pec-deck-fly": {
    steps: [
      "Adjust the seat so your upper arms are near shoulder height, then sit against the backrest with your feet flat.",
      "Rest bent forearms on the pads or grasp the handles with elbows slightly bent, depending on the machine.",
      "Squeeze your chest muscles to sweep both arms smoothly forward in a wide arc until the handles nearly meet in front of your sternum.",
      "Return the arms slowly back to a comfortable chest stretch without letting the weight stack bang."
    ],
  },
  "dumbbell-chest-fly": {
    steps: [
      "Lie flat on a bench with feet planted and your shoulder blades set back against the pad.",
      "Hold two dumbbells above your chest with palms facing each other and a soft bend in your elbows.",
      "Open your arms in wide arcs until your upper arms are roughly level with your torso.",
      "Sweep both dumbbells back together above your chest along the same arc."
    ],
  },
  "reverse-pec-deck": {
    steps: [
      "Set the handles for a reverse fly and sit facing the pad with your chest supported and handles at shoulder height.",
      "Reach forward to grasp the handles with a neutral or overhand grip and keep a slight bend in your elbows.",
      "Sweep your arms smoothly backward in a wide arc until they align with your torso, squeezing your rear delts and upper back.",
      "Control the handles slowly back to the starting position without letting the weight stack touch down."
    ],
  },
  "band-pull-apart": {
    steps: [
      "Hold a band in front of your chest with straight arms and hands about shoulder-width apart.",
      "Spread your hands until your arms open to either side and the band approaches your chest.",
      "Bring your hands forward without letting the band snap back."
    ],
  },
};
