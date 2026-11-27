text = open("/tmp/pgraph/inputs/file").read().strip()
open("/tmp/pgraph/outputs/result", "w").write(text.upper())
print("python got:", text.upper())
