// Asset categories (assets.category). Lives outside the client AssetSheet so
// server components (the employee dashboard) can read the labels too.
export const ASSET_CATEGORIES = [
  { value: "notebook", label: "โน้ตบุ๊ก" },
  { value: "desktop", label: "คอมพิวเตอร์ตั้งโต๊ะ" },
  { value: "monitor", label: "จอภาพ" },
  { value: "printer", label: "เครื่องพิมพ์/สแกนเนอร์" },
  { value: "phone", label: "โทรศัพท์/แท็บเล็ต" },
  { value: "server", label: "เซิร์ฟเวอร์/อุปกรณ์เครือข่าย" },
  { value: "locker_key", label: "กุญแจตู้ล็อกเกอร์" },
  { value: "hardware", label: "ฮาร์ดแวร์อื่นๆ" },
  { value: "software", label: "ซอฟต์แวร์" },
  { value: "furniture", label: "เฟอร์นิเจอร์" },
  { value: "vehicle", label: "ยานพาหนะ" },
  { value: "other", label: "อื่นๆ" },
];

export const assetCategoryLabel = (value: string) => ASSET_CATEGORIES.find((c) => c.value === value)?.label ?? value;
