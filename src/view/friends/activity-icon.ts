import type { ControlIcon } from "../../ui/icon";

/** A drawing for the activities people do most. Everything else gets one mark. */
const ACTIVITY_ICONS = new Map<string, ControlIcon>();
const draw = (icon: ControlIcon, names: readonly string[]) => {
  for (const name of names) ACTIVITY_ICONS.set(name, icon);
};
draw("bike", ["Zone 2 cycling", "Assault bike", "Bike ride", "Mountain biking", "Spin class"]);
draw("climb", ["Hike", "Ruck", "Rock climbing", "Skiing", "Snowboarding"]);
draw("feet", ["Easy run", "Run", "Trail run", "Walk", "Incline treadmill walk", "Stair climber"]);
draw("water", ["Swim", "Rowing intervals", "Kayaking", "Paddleboarding", "Surfing"]);
draw("calm", ["Yoga", "Pilates", "Tai chi"]);
draw("game", ["Pickleball", "Padel", "Tennis", "Basketball", "Soccer", "Volleyball", "Badminton", "Golf", "Sport"]);

export function activityIcon(activity: string | undefined): ControlIcon {
  return ACTIVITY_ICONS.get(activity ?? "") ?? "active";
}
