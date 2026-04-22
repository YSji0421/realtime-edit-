import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDocumentsCollection } from "../db/mongo.js";

const router = Router();

function serialize(doc: { _id: ObjectId; title: string; createdAt: Date; updatedAt: Date }) {
  return {
    id: doc._id.toHexString(),
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

router.get("/", async (_req, res) => {
  const docs = await getDocumentsCollection()
    .find({}, { projection: { latestState: 0 } })
    .sort({ updatedAt: -1 })
    .toArray();
  res.json(docs.map((d) => serialize(d as any)));
});

router.post("/", async (req, res) => {
  const title =
    typeof req.body?.title === "string" && req.body.title.length > 0
      ? req.body.title
      : "Untitled Document";
  const now = new Date();
  const result = await getDocumentsCollection().insertOne({
    title,
    createdAt: now,
    updatedAt: now,
  });
  const doc = await getDocumentsCollection().findOne({ _id: result.insertedId });
  res.status(201).json(serialize(doc as any));
});

router.get("/:id", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const doc = await getDocumentsCollection().findOne(
    { _id: new ObjectId(req.params.id) },
    { projection: { latestState: 0 } },
  );
  if (!doc) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json(serialize(doc as any));
});

router.patch("/:id", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const title = typeof req.body?.title === "string" ? req.body.title : undefined;
  if (title === undefined) {
    res.status(400).json({ error: "title required" });
    return;
  }
  const now = new Date();
  const result = await getDocumentsCollection().findOneAndUpdate(
    { _id: new ObjectId(req.params.id) },
    { $set: { title, updatedAt: now } },
    { returnDocument: "after", projection: { latestState: 0 } },
  );
  if (!result) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json(serialize(result as any));
});

export default router;
