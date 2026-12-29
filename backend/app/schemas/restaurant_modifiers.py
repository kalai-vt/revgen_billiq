from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat

ModifierKind = Literal["addon", "instruction"]
FulfillmentMode = Literal["dine_in", "parcel"]


class ModifierInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: ModifierKind
    name: str = Field(min_length=1, max_length=120)
    active: bool = True
    rate: Decimal = Field(default=0, ge=0, max_digits=10, decimal_places=2)
    max_quantity: int = Field(default=1, ge=1, le=99)
    category_ids: list[str] = Field(default_factory=list, max_length=100)
    product_ids: list[str] = Field(default_factory=list, max_length=100)
    choices: list[str] = Field(default_factory=list, max_length=30)
    allow_multiple: bool = False
    required: bool = False


class ModifierOut(ModifierInput):
    model_config = ConfigDict(from_attributes=True)

    id: str


class AddonSelection(BaseModel):
    id: str
    quantity: int = Field(ge=1, le=99)


class InstructionSelection(BaseModel):
    id: str
    choices: list[str] = Field(max_length=30)


class ModifierSelections(BaseModel):
    model_config = ConfigDict(extra="forbid")

    addons: list[AddonSelection] | None = Field(default=None, max_length=30)
    instructions: list[InstructionSelection] | None = Field(default=None, max_length=30)


class QuickInstructionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    label: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")
    enabled: bool = True


class ItemNotesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_ids: list[str] = Field(min_length=1, max_length=1000)
    notes: str | None = Field(max_length=500)
    quick_instruction_ids: list[str] | None = Field(default=None, max_length=20)


class OrderItemOptions(ModifierSelections):
    model_config = ConfigDict(extra="forbid")

    quantity: FiniteFloat | None = Field(default=None, gt=0)
    fulfillment_mode: FulfillmentMode | None = None
    quick_instruction_ids: list[str] | None = Field(default=None, max_length=20)
    notes: str | None = Field(default=None, max_length=500)
