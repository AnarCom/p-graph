text = open("/inputs/file").read().strip()
extra = open("/inputs/text").read().strip()
open("/outputs/result", "w").write((text + " " + extra).upper())
print("python got:", text, extra)
